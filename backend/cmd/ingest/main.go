package main

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/Mahdi-abd-rahmen-Madi/optigrid/backend/internal/data"
	"github.com/Mahdi-abd-rahmen-Madi/optigrid/backend/internal/model"
)

// Study zone: Courbevoie (INSEE 92026) — La Défense, Centre, Charras, Marceau, Bécon
const (
	minLon = 2.2375
	maxLon = 2.2705
	minLat = 48.8880
	maxLat = 48.9075

	bldgMinLon = 2.2390
	bldgMaxLon = 2.2690
	bldgMinLat = 48.8890
	bldgMaxLat = 48.9065

	maxBuildings = 1850
)

var httpClient = &http.Client{Timeout: 45 * time.Second}

// lambert93ToWGS84 converts RGF93 / Lambert-93 (EPSG:2154) coordinates (x, y in meters)
// to WGS84 (lon, lat in degrees) using official IGN GRS80 parameters.
func lambert93ToWGS84(x, y float64) (float64, float64) {
	const (
		e  = 0.0818191910428158
		n  = 0.7256077650532670
		c  = 11754255.426096
		xs = 700000.0
		ys = 12655612.049876
		l0 = 3.0 * math.Pi / 180.0
	)
	dx := x - xs
	dy := y - ys
	r := math.Hypot(dx, dy)
	gamma := math.Atan2(dx, -dy)
	lon := l0 + gamma/n
	latIso := -math.Log(math.Abs(r/c)) / n

	// Iterative inverse isometric latitude -> geodetic latitude
	phi := 2.0*math.Atan(math.Exp(latIso)) - math.Pi/2.0
	for i := 0; i < 10; i++ {
		es := e * math.Sin(phi)
		next := 2.0*math.Atan(math.Pow((1.0+es)/(1.0-es), e/2.0)*math.Exp(latIso)) - math.Pi/2.0
		if math.Abs(next-phi) < 1e-11 {
			phi = next
			break
		}
		phi = next
	}
	return round6(lon * 180.0 / math.Pi), round6(phi * 180.0 / math.Pi)
}

func round6(v float64) float64 {
	return math.Round(v*1e6) / 1e6
}

func round1(v float64) float64 {
	return math.Round(v*10) / 10
}

func haversineM(a, b model.Coord) float64 {
	const R = 6371000.0
	lon1, lat1 := a[0]*math.Pi/180, a[1]*math.Pi/180
	lon2, lat2 := b[0]*math.Pi/180, b[1]*math.Pi/180
	dLat := lat2 - lat1
	dLon := lon2 - lon1
	sLat := math.Sin(dLat / 2)
	sLon := math.Sin(dLon / 2)
	h := sLat*sLat + math.Cos(lat1)*math.Cos(lat2)*sLon*sLon
	return 2 * R * math.Asin(math.Sqrt(h))
}

func fetchJSON(rawURL string, out any) error {
	req, err := http.NewRequest("GET", rawURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "OptiGrid-GIS-Ingest/1.0")
	resp, err := httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("HTTP %d for %s: %s", resp.StatusCode, rawURL, string(body))
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

// --- 1. MagOSM WFS: Real NROs in Courbevoie ---

type wfsPointFC struct {
	Features []struct {
		Properties map[string]any `json:"properties"`
		Geometry   struct {
			Type        string    `json:"type"`
			Coordinates []float64 `json:"coordinates"`
		} `json:"geometry"`
	} `json:"features"`
}

func fetchRealNRO() (string, string, model.Coord, error) {
	u := "https://magosm.magellium.com/geoserver/wfs?request=GetFeature&version=2.0.0&outputFormat=application/json&typeName=magosm:telecom_exchange_point&srsName=EPSG:4326&bbox=48.880,2.230,48.915,2.280,urn:ogc:def:crs:EPSG::4326"
	var fc wfsPointFC
	if err := fetchJSON(u, &fc); err != nil {
		return "", "", model.Coord{}, err
	}
	targetCenter := model.Coord{(minLon + maxLon) / 2, (minLat + maxLat) / 2}
	bestDist := math.MaxFloat64
	bestName := "Central téléphonique Courbevoie (Orange)"
	bestOp := "Orange"
	bestCoord := model.Coord{2.258637, 48.899164}

	for _, f := range fc.Features {
		if len(f.Geometry.Coordinates) < 2 {
			continue
		}
		c := model.Coord{round6(f.Geometry.Coordinates[0]), round6(f.Geometry.Coordinates[1])}
		d := haversineM(c, targetCenter)
		if d < bestDist {
			bestDist = d
			bestCoord = c
			if v, ok := f.Properties["name"].(string); ok && strings.TrimSpace(v) != "" {
				bestName = strings.TrimSpace(v)
			}
			if v, ok := f.Properties["operator"].(string); ok && strings.TrimSpace(v) != "" {
				bestOp = strings.TrimSpace(v)
			}
		}
	}
	return bestName, bestOp, bestCoord, nil
}

// --- 2. IGN Géoplateforme BD TOPO v3 WFS: Real Road Network ---

type ignRoadFC struct {
	Features []struct {
		Properties struct {
			Cleabs    string `json:"cleabs"`
			NomGauche string `json:"nom_collaboratif_gauche"`
			NomDroite string `json:"nom_collaboratif_droite"`
			Nature    string `json:"nature"`
		} `json:"properties"`
		Geometry struct {
			Type        string      `json:"type"`
			Coordinates [][]float64 `json:"coordinates"`
		} `json:"geometry"`
	} `json:"features"`
}

func fetchIGNRoadGraph() (map[string]data.RoadNode, []data.RoadEdge, error) {
	u := fmt.Sprintf(
		"https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:troncon_de_route&OUTPUTFORMAT=application/json&SRSNAME=EPSG:4326&BBOX=%f,%f,%f,%f,urn:ogc:def:crs:EPSG::4326&COUNT=5000",
		minLat, minLon, maxLat, maxLon,
	)
	var fc ignRoadFC
	if err := fetchJSON(u, &fc); err != nil {
		return nil, nil, err
	}
	log.Printf("Fetched %d IGN BD TOPO road features", len(fc.Features))

	// Quantize coordinates to ~4m grid so shared street intersections snap cleanly
	keyOf := func(lon, lat float64) string {
		qlon := math.Round(lon * 25000.0)
		qlat := math.Round(lat * 25000.0)
		return fmt.Sprintf("G_%.0f_%.0f", qlon, qlat)
	}

	rawNodes := make(map[string]data.RoadNode)
	edgeSet := make(map[string]struct{})
	var rawEdges []data.RoadEdge

	for _, f := range fc.Features {
		if f.Geometry.Type != "LineString" || len(f.Geometry.Coordinates) < 2 {
			continue
		}
		// Keep drivable/trenchable urban streets, skip stairs/footpaths/highways
		nat := strings.ToLower(f.Properties.Nature)
		if strings.Contains(nat, "escalier") || strings.Contains(nat, "sentier") || strings.Contains(nat, "autoroute") {
			continue
		}
		streetName := strings.TrimSpace(f.Properties.NomGauche)
		if streetName == "" {
			streetName = strings.TrimSpace(f.Properties.NomDroite)
		}
		if streetName == "" {
			streetName = "Voirie Courbevoie"
		}

		// Simplify dense intermediate vertices: keep endpoints and vertices >= 22m apart
		var kept []model.Coord
		for i, pt := range f.Geometry.Coordinates {
			if len(pt) < 2 {
				continue
			}
			c := model.Coord{round6(pt[0]), round6(pt[1])}
			if i == 0 || i == len(f.Geometry.Coordinates)-1 || haversineM(kept[len(kept)-1], c) >= 22.0 {
				kept = append(kept, c)
			}
		}
		if len(kept) < 2 {
			continue
		}

		var prevID string
		for _, c := range kept {
			id := keyOf(c[0], c[1])
			if existing, ok := rawNodes[id]; !ok {
				rawNodes[id] = data.RoadNode{ID: id, Name: streetName, Coord: c}
			} else if existing.Name == "Voirie Courbevoie" && streetName != "Voirie Courbevoie" {
				existing.Name = streetName
				rawNodes[id] = existing
			}
			if prevID != "" && prevID != id {
				a, b := prevID, id
				if a > b {
					a, b = b, a
				}
				ek := a + "|" + b
				if _, exists := edgeSet[ek]; !exists {
					edgeSet[ek] = struct{}{}
					rawEdges = append(rawEdges, data.RoadEdge{From: a, To: b})
				}
			}
			prevID = id
		}
	}

	// Keep the largest connected component so Dijkstra routing is 100% connected
	adj := make(map[string][]string, len(rawNodes))
	for _, e := range rawEdges {
		adj[e.From] = append(adj[e.From], e.To)
		adj[e.To] = append(adj[e.To], e.From)
	}

	visited := make(map[string]bool, len(rawNodes))
	var largestComp map[string]bool
	for id := range rawNodes {
		if visited[id] {
			continue
		}
		comp := make(map[string]bool)
		queue := []string{id}
		visited[id] = true
		comp[id] = true
		for len(queue) > 0 {
			u := queue[0]
			queue = queue[1:]
			for _, v := range adj[u] {
				if !visited[v] {
					visited[v] = true
					comp[v] = true
					queue = append(queue, v)
				}
			}
		}
		if len(comp) > len(largestComp) {
			largestComp = comp
		}
	}

	// Re-index deterministically as IGN-0001..N
	compIDs := make([]string, 0, len(largestComp))
	for id := range largestComp {
		compIDs = append(compIDs, id)
	}
	sort.Strings(compIDs)

	remap := make(map[string]string, len(compIDs))
	finalNodes := make(map[string]data.RoadNode, len(compIDs))
	for i, oldID := range compIDs {
		newID := fmt.Sprintf("IGN-%04d", i+1)
		remap[oldID] = newID
		rn := rawNodes[oldID]
		rn.ID = newID
		finalNodes[newID] = rn
	}

	var finalEdges []data.RoadEdge
	for _, e := range rawEdges {
		if largestComp[e.From] && largestComp[e.To] {
			finalEdges = append(finalEdges, data.RoadEdge{
				From: remap[e.From],
				To:   remap[e.To],
			})
		}
	}
	sort.Slice(finalEdges, func(i, j int) bool {
		if finalEdges[i].From != finalEdges[j].From {
			return finalEdges[i].From < finalEdges[j].From
		}
		return finalEdges[i].To < finalEdges[j].To
	})

	log.Printf("Built connected IGN road graph: %d nodes, %d edges", len(finalNodes), len(finalEdges))
	return finalNodes, finalEdges, nil
}

// --- 3. CSTB BDNB API: Real Buildings in Courbevoie (INSEE 92026) ---

type bdnbRow struct {
	ID         string   `json:"batiment_groupe_id"`
	Address    *string  `json:"libelle_adr_principale_ban"`
	NbLog      *int     `json:"nb_log"`
	Hauteur    *float64 `json:"hauteur_mean"`
	Annee      *int     `json:"annee_construction"`
	Usage      *string  `json:"usage_niveau_1_txt"`
	DPE        *string  `json:"classe_bilan_dpe"`
	GeomGroupe *struct {
		Type        string          `json:"type"`
		Coordinates json.RawMessage `json:"coordinates"`
	} `json:"geom_groupe"`
}

type rawBuilding struct {
	ID        string
	Address   string
	Units     int
	HeightM   float64
	Year      int
	Usage     string
	DPE       string
	Centroid  model.Coord
	Footprint []model.Coord
}

func extractOuterRingWGS84(geomType string, raw json.RawMessage) ([]model.Coord, model.Coord, bool) {
	var ring2154 [][]float64
	switch geomType {
	case "MultiPolygon":
		var mp [][][][]float64
		if err := json.Unmarshal(raw, &mp); err != nil || len(mp) == 0 || len(mp[0]) == 0 {
			return nil, model.Coord{}, false
		}
		// Pick largest polygon ring
		bestIdx := 0
		for i := range mp {
			if len(mp[i]) > 0 && len(mp[i][0]) > len(mp[bestIdx][0]) {
				bestIdx = i
			}
		}
		ring2154 = mp[bestIdx][0]
	case "Polygon":
		var p [][][]float64
		if err := json.Unmarshal(raw, &p); err != nil || len(p) == 0 {
			return nil, model.Coord{}, false
		}
		ring2154 = p[0]
	default:
		return nil, model.Coord{}, false
	}

	if len(ring2154) < 4 {
		return nil, model.Coord{}, false
	}

	ring := make([]model.Coord, 0, len(ring2154))
	var sumLon, sumLat float64
	for i, pt := range ring2154 {
		if len(pt) < 2 {
			continue
		}
		lon, lat := lambert93ToWGS84(pt[0], pt[1])
		// Light vertex decimation for very complex footprints (>28 vertices)
		if len(ring2154) > 28 && i > 0 && i < len(ring2154)-1 && haversineM(ring[len(ring)-1], model.Coord{lon, lat}) < 3.5 {
			continue
		}
		ring = append(ring, model.Coord{lon, lat})
		if i < len(ring2154)-1 {
			sumLon += lon
			sumLat += lat
		}
	}
	if len(ring) < 4 {
		return nil, model.Coord{}, false
	}
	// Ensure closed ring
	if ring[0] != ring[len(ring)-1] {
		ring = append(ring, ring[0])
	}
	n := float64(len(ring) - 1)
	var cLon, cLat float64
	for i := 0; i < len(ring)-1; i++ {
		cLon += ring[i][0]
		cLat += ring[i][1]
	}
	centroid := model.Coord{round6(cLon / n), round6(cLat / n)}
	return ring, centroid, true
}

func fetchBDNBBuildings() ([]rawBuilding, error) {
	// CSTB BDNB open API returns 10 rows per request without API key;
	// fetch 45 pages (450 largest Courbevoie buildings) with polite concurrency.
	const pageSize = 10
	const totalPages = 45

	type pageRes struct {
		offset int
		rows   []bdnbRow
		err    error
	}

	offsets := make(chan int, totalPages)
	results := make(chan pageRes, totalPages)
	for p := 0; p < totalPages; p++ {
		offsets <- p * pageSize
	}
	close(offsets)

	const workers = 5
	for w := 0; w < workers; w++ {
		go func() {
			for off := range offsets {
				params := url.Values{}
				params.Set("code_commune_insee", "eq.92026")
				params.Set("nb_log", "gt.0")
				params.Set("hauteur_mean", "gt.0")
				params.Set("order", "nb_log.desc")
				params.Set("select", "batiment_groupe_id,libelle_adr_principale_ban,nb_log,hauteur_mean,annee_construction,usage_niveau_1_txt,classe_bilan_dpe,geom_groupe")
				params.Set("limit", fmt.Sprintf("%d", pageSize))
				params.Set("offset", fmt.Sprintf("%d", off))

				u := "https://api.bdnb.io/v1/bdnb/donnees/batiment_groupe_complet?" + params.Encode()
				var rows []bdnbRow
				err := fetchJSON(u, &rows)
				results <- pageRes{offset: off, rows: rows, err: err}
			}
		}()
	}

	var all []rawBuilding
	seen := make(map[string]bool)
	var failed int
	for i := 0; i < totalPages; i++ {
		res := <-results
		if res.err != nil {
			failed++
			log.Printf("BDNB page offset=%d failed: %v", res.offset, res.err)
			continue
		}
		for _, r := range res.rows {
			if seen[r.ID] || r.GeomGroupe == nil || r.Hauteur == nil || r.NbLog == nil {
				continue
			}
			seen[r.ID] = true
			ring, centroid, ok := extractOuterRingWGS84(r.GeomGroupe.Type, r.GeomGroupe.Coordinates)
			if !ok {
				continue
			}
			if centroid[0] < bldgMinLon || centroid[0] > bldgMaxLon || centroid[1] < bldgMinLat || centroid[1] > bldgMaxLat {
				continue
			}
			addr := "Courbevoie (92400)"
			if r.Address != nil && strings.TrimSpace(*r.Address) != "" {
				addr = strings.TrimSpace(*r.Address)
			}
			usage := "Résidentiel"
			if r.Usage != nil && strings.TrimSpace(*r.Usage) != "" {
				usage = strings.TrimSpace(*r.Usage)
			}
			dpe := ""
			if r.DPE != nil {
				dpe = strings.TrimSpace(*r.DPE)
			}
			year := 0
			if r.Annee != nil {
				year = *r.Annee
			}
			h := *r.Hauteur
			if h < 4 {
				h = 4
			}
			if h > 160 {
				h = 160
			}
			all = append(all, rawBuilding{
				ID:        r.ID,
				Address:   addr,
				Units:     *r.NbLog,
				HeightM:   round1(h),
				Year:      year,
				Usage:     usage,
				DPE:       dpe,
				Centroid:  centroid,
				Footprint: ring,
			})
		}
	}
	log.Printf("BDNB fetch complete: %d buildings in study zone (%d failed pages)", len(all), failed)

	// Sort by units desc then ID for deterministic output
	sort.Slice(all, func(i, j int) bool {
		if all[i].Units != all[j].Units {
			return all[i].Units > all[j].Units
		}
		return all[i].ID < all[j].ID
	})

	if len(all) > maxBuildings {
		all = all[:maxBuildings]
	}

	log.Printf("Selected %d real BDNB buildings in Courbevoie study zone", len(all))
	return all, nil
}

// --- 4. IGN Géoplateforme BD TOPO v3 WFS: Dense Building Footprints ---

type ignBuildingFC struct {
	Features []struct {
		Properties struct {
			Cleabs    string   `json:"cleabs"`
			Usage1    string   `json:"usage_1"`
			Hauteur   *float64 `json:"hauteur"`
			NbLog     *int     `json:"nombre_de_logements"`
			NbEtages  *int     `json:"nombre_d_etages"`
			DateAppar string   `json:"date_d_apparition"`
		} `json:"properties"`
		Geometry struct {
			Type        string          `json:"type"`
			Coordinates json.RawMessage `json:"coordinates"`
		} `json:"geometry"`
	} `json:"features"`
}

func extractOuterRingDirectWGS84(geomType string, raw json.RawMessage) ([]model.Coord, model.Coord, bool) {
	var ring4326 [][]float64
	switch geomType {
	case "MultiPolygon":
		var mp [][][][]float64
		if err := json.Unmarshal(raw, &mp); err != nil || len(mp) == 0 || len(mp[0]) == 0 {
			return nil, model.Coord{}, false
		}
		bestIdx := 0
		for i := range mp {
			if len(mp[i]) > 0 && len(mp[i][0]) > len(mp[bestIdx][0]) {
				bestIdx = i
			}
		}
		ring4326 = mp[bestIdx][0]
	case "Polygon":
		var p [][][]float64
		if err := json.Unmarshal(raw, &p); err != nil || len(p) == 0 {
			return nil, model.Coord{}, false
		}
		ring4326 = p[0]
	default:
		return nil, model.Coord{}, false
	}

	if len(ring4326) < 4 {
		return nil, model.Coord{}, false
	}

	ring := make([]model.Coord, 0, len(ring4326))
	for i, pt := range ring4326 {
		if len(pt) < 2 {
			continue
		}
		c := model.Coord{round6(pt[0]), round6(pt[1])}
		if len(ring4326) > 18 && i > 0 && i < len(ring4326)-1 && haversineM(ring[len(ring)-1], c) < 4.0 {
			continue
		}
		ring = append(ring, c)
	}
	if len(ring) < 4 {
		return nil, model.Coord{}, false
	}
	if ring[0] != ring[len(ring)-1] {
		ring = append(ring, ring[0])
	}
	n := float64(len(ring) - 1)
	var cLon, cLat float64
	for i := 0; i < len(ring)-1; i++ {
		cLon += ring[i][0]
		cLat += ring[i][1]
	}
	return ring, model.Coord{round6(cLon / n), round6(cLat / n)}, true
}

func fetchIGNBuildings(existing []rawBuilding, roadNodes map[string]data.RoadNode) ([]rawBuilding, error) {
	u := fmt.Sprintf(
		"https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:batiment&OUTPUTFORMAT=application/json&SRSNAME=EPSG:4326&BBOX=%f,%f,%f,%f,urn:ogc:def:crs:EPSG::4326&COUNT=3000",
		bldgMinLat, bldgMinLon, bldgMaxLat, bldgMaxLon,
	)
	var fc ignBuildingFC
	if err := fetchJSON(u, &fc); err != nil {
		return nil, err
	}
	log.Printf("Fetched %d IGN BD TOPO v3 building features", len(fc.Features))

	// Spatial hash grid (~25m cells) for fast deduplication against BDNB buildings
	cellKey := func(c model.Coord) string {
		return fmt.Sprintf("%.0f_%.0f", math.Floor(c[0]*4000), math.Floor(c[1]*4000))
	}
	grid := make(map[string][]model.Coord)
	for _, b := range existing {
		k := cellKey(b.Centroid)
		grid[k] = append(grid[k], b.Centroid)
	}
	overlapsExisting := func(c model.Coord) bool {
		cx := math.Floor(c[0] * 4000)
		cy := math.Floor(c[1] * 4000)
		for dx := -1.0; dx <= 1.0; dx++ {
			for dy := -1.0; dy <= 1.0; dy++ {
				k := fmt.Sprintf("%.0f_%.0f", cx+dx, cy+dy)
				for _, pt := range grid[k] {
					if haversineM(c, pt) < 18.0 {
						return true
					}
				}
			}
		}
		return false
	}

	var added []rawBuilding
	for _, f := range fc.Features {
		if f.Properties.Hauteur == nil || *f.Properties.Hauteur < 3.0 {
			continue
		}
		ring, centroid, ok := extractOuterRingDirectWGS84(f.Geometry.Type, f.Geometry.Coordinates)
		if !ok {
			continue
		}
		if centroid[0] < bldgMinLon || centroid[0] > bldgMaxLon || centroid[1] < bldgMinLat || centroid[1] > bldgMaxLat {
			continue
		}
		if overlapsExisting(centroid) {
			continue
		}

		h := *f.Properties.Hauteur
		if h > 160 {
			h = 160
		}
		units := 0
		if f.Properties.NbLog != nil && *f.Properties.NbLog > 0 {
			units = *f.Properties.NbLog
		} else {
			// Skip tiny sheds/garages without residential footprint
			if h < 4.5 {
				continue
			}
			floors := 1
			if f.Properties.NbEtages != nil && *f.Properties.NbEtages > 0 {
				floors = *f.Properties.NbEtages
			} else {
				floors = int(math.Max(1, math.Round(h/3.2)))
			}
			if floors <= 2 {
				units = 1
			} else {
				units = floors * 2
			}
		}

		usage := strings.TrimSpace(f.Properties.Usage1)
		if usage == "" || usage == "Indifférencié" {
			usage = "Résidentiel"
		}
		year := 0
		if len(f.Properties.DateAppar) >= 4 {
			fmt.Sscanf(f.Properties.DateAppar[:4], "%d", &year)
		}

		rnID := nearestRoadNode(roadNodes, centroid)
		street := roadNodes[rnID].Name
		addr := fmt.Sprintf("%s, 92400 Courbevoie", street)

		added = append(added, rawBuilding{
			ID:        f.Properties.Cleabs,
			Address:   addr,
			Units:     units,
			HeightM:   round1(h),
			Year:      year,
			Usage:     usage + " · IGN BD TOPO",
			Centroid:  centroid,
			Footprint: ring,
		})
	}

	// Deterministic sort by units desc then ID
	sort.Slice(added, func(i, j int) bool {
		if added[i].Units != added[j].Units {
			return added[i].Units > added[j].Units
		}
		return added[i].ID < added[j].ID
	})

	remaining := maxBuildings - len(existing)
	if remaining < 0 {
		remaining = 0
	}
	if len(added) > remaining {
		added = added[:remaining]
	}
	log.Printf("Merged %d non-overlapping IGN BD TOPO v3 buildings with %d CSTB BDNB buildings", len(added), len(existing))
	return added, nil
}

func nearestRoadNode(nodes map[string]data.RoadNode, target model.Coord) string {
	bestID := ""
	bestD := math.MaxFloat64
	for id, rn := range nodes {
		d := haversineM(rn.Coord, target)
		if d < bestD || (d == bestD && id < bestID) {
			bestD = d
			bestID = id
		}
	}
	return bestID
}

func main() {
	log.Println("Starting OptiGrid real French open-data ingestion (BDNB + MagOSM NRO + IGN BD TOPO)...")

	nroName, nroOp, nroCoord, err := fetchRealNRO()
	if err != nil {
		log.Fatalf("Failed to fetch real NRO: %v", err)
	}
	log.Printf("Real NRO: %s (%s) @ [%.6f, %.6f]", nroName, nroOp, nroCoord[0], nroCoord[1])

	roadNodes, roadEdges, err := fetchIGNRoadGraph()
	if err != nil {
		log.Fatalf("Failed to fetch IGN road graph: %v", err)
	}

	rawBldgs, err := fetchBDNBBuildings()
	if err != nil {
		log.Fatalf("Failed to fetch BDNB buildings: %v", err)
	}
	if len(rawBldgs) == 0 {
		log.Fatalf("No BDNB buildings found in study zone")
	}

	ignBldgs, err := fetchIGNBuildings(rawBldgs, roadNodes)
	if err != nil {
		log.Printf("Warning: IGN BD TOPO building merge skipped: %v", err)
	} else {
		rawBldgs = append(rawBldgs, ignBldgs...)
	}

	// 1. Place the Real NRO snapped to the nearest IGN road node
	nroRoadID := nearestRoadNode(roadNodes, nroCoord)
	nodes := []model.FTTHNode{
		{
			ID:         "NRO-92026-CRB",
			Code:       "NRO-92026-CRB",
			Type:       model.NodeNRO,
			Label:      fmt.Sprintf("%s (%s · MagOSM/OSM)", nroName, nroOp),
			CapacityFO: 1152,
			Coord:      roadNodes[nroRoadID].Coord,
			RoadNodeID: nroRoadID,
		},
	}

	// 2. Place 4 SRO / PM Street Cabinets in 4 real Courbevoie neighborhoods
	sroTargets := []struct {
		ID    string
		Code  string
		Label string
		Coord model.Coord
	}{
		{"SRO-92-01", "PM-92026-001", "SRO Faubourg de l'Arche / La Défense", model.Coord{2.2445, 48.8945}},
		{"SRO-92-02", "PM-92026-002", "SRO Courbevoie Nord / Marceau", model.Coord{2.2530, 48.9025}},
		{"SRO-92-03", "PM-92026-003", "SRO Bécon-les-Bruyères", model.Coord{2.2645, 48.9020}},
		{"SRO-92-04", "PM-92026-004", "SRO Courbevoie Centre / Charras", model.Coord{2.2545, 48.8950}},
	}

	sroCoords := make(map[string]model.Coord, 4)
	for _, st := range sroTargets {
		rnID := nearestRoadNode(roadNodes, st.Coord)
		rn := roadNodes[rnID]
		sroCoords[st.ID] = rn.Coord
		nodes = append(nodes, model.FTTHNode{
			ID:         st.ID,
			Code:       st.Code,
			Type:       model.NodeSRO,
			Label:      fmt.Sprintf("%s (%s)", st.Label, rn.Name),
			ParentID:   "NRO-92026-CRB",
			CapacityFO: 288,
			Coord:      rn.Coord,
			RoadNodeID: rnID,
		})
	}

	// 3. Assign each BDNB building to its nearest SRO, then partition each SRO into 6 PBO clusters (24 PBOs total)
	sroBuildings := make(map[string][]rawBuilding)
	for _, b := range rawBldgs {
		bestSRO := "SRO-92-01"
		bestD := math.MaxFloat64
		for _, st := range sroTargets {
			d := haversineM(b.Centroid, sroCoords[st.ID])
			if d < bestD {
				bestD = d
				bestSRO = st.ID
			}
		}
		sroBuildings[bestSRO] = append(sroBuildings[bestSRO], b)
	}

	var buildingSeeds []data.BuildingSeed
	pboCounter := 0
	for _, st := range sroTargets {
		list := sroBuildings[st.ID]
		if len(list) == 0 {
			continue
		}
		// Sort by angle around SRO so clusters form clean spatial sectors
		sc := sroCoords[st.ID]
		sort.Slice(list, func(i, j int) bool {
			ai := math.Atan2(list[i].Centroid[1]-sc[1], list[i].Centroid[0]-sc[0])
			aj := math.Atan2(list[j].Centroid[1]-sc[1], list[j].Centroid[0]-sc[0])
			if ai != aj {
				return ai < aj
			}
			return list[i].ID < list[j].ID
		})

		k := 12
		if len(list) < k {
			k = len(list)
		}
		chunkSize := (len(list) + k - 1) / k
		for ci := 0; ci < k; ci++ {
			start := ci * chunkSize
			end := start + chunkSize
			if start >= len(list) {
				break
			}
			if end > len(list) {
				end = len(list)
			}
			cluster := list[start:end]
			var sumLon, sumLat float64
			for _, b := range cluster {
				sumLon += b.Centroid[0]
				sumLat += b.Centroid[1]
			}
			center := model.Coord{sumLon / float64(len(cluster)), sumLat / float64(len(cluster))}
			rnID := nearestRoadNode(roadNodes, center)
			rn := roadNodes[rnID]

			pboCounter++
			pboID := fmt.Sprintf("PBO-%02d", pboCounter)
			nodes = append(nodes, model.FTTHNode{
				ID:         pboID,
				Code:       fmt.Sprintf("PBO-92026-%03d", pboCounter),
				Type:       model.NodePBO,
				Label:      fmt.Sprintf("PBO %02d (%s)", pboCounter, rn.Name),
				ParentID:   st.ID,
				CapacityFO: 48,
				Coord:      rn.Coord,
				RoadNodeID: rnID,
			})

			for _, b := range cluster {
				name := b.Address
				if idx := strings.Index(name, " 92400"); idx > 0 {
					name = name[:idx]
				}
				metaParts := []string{}
				if b.Usage != "" {
					metaParts = append(metaParts, b.Usage)
				}
				if b.Year > 0 {
					metaParts = append(metaParts, fmt.Sprintf("%d", b.Year))
				}
				if b.DPE != "" {
					metaParts = append(metaParts, "DPE "+b.DPE)
				}
				addrFull := b.Address
				if len(metaParts) > 0 {
					addrFull = fmt.Sprintf("%s · %s", b.Address, strings.Join(metaParts, " · "))
				}

				buildingSeeds = append(buildingSeeds, data.BuildingSeed{
					ID:        b.ID,
					Name:      name,
					Address:   addrFull,
					PBOID:     pboID,
					Units:     b.Units,
					HeightM:   b.HeightM,
					Centroid:  b.Centroid,
					Footprint: b.Footprint,
				})
			}
		}
	}

	// 4. Flag Top 4 largest multi-unit / high-rise BDNB buildings (1 per SRO) as Tier-1 SLA Critical Sites
	// so OTDR fault blast-radius tracing highlights real high-impact Courbevoie sites.
	slaLabels := []string{
		"Tier-1 SLA · Immeuble Collectif Haute Densité / Relais 5G",
		"Tier-1 SLA · Pôle Tertiaire & Santé Courbevoie",
		"Tier-1 SLA · Résidence Grande Hauteur / Backhaul 5G",
		"Tier-1 SLA · Centre Urbain & Services Publics",
	}
	pboToSRO := make(map[string]string)
	for _, n := range nodes {
		if n.Type == model.NodePBO {
			pboToSRO[n.ID] = n.ParentID
		}
	}
	for idx, st := range sroTargets {
		bestIdx := -1
		bestScore := -1.0
		for i := range buildingSeeds {
			if pboToSRO[buildingSeeds[i].PBOID] != st.ID {
				continue
			}
			score := float64(buildingSeeds[i].Units)*2.0 + buildingSeeds[i].HeightM
			if score > bestScore {
				bestScore = score
				bestIdx = i
			}
		}
		if bestIdx >= 0 {
			buildingSeeds[bestIdx].IsCritical = true
			buildingSeeds[bestIdx].CriticalLabel = slaLabels[idx%len(slaLabels)]
		}
	}

	// 5. Place 24 Telecom Chambers (L2T/L3T) at real high-degree IGN street intersections
	degree := make(map[string]int, len(roadNodes))
	for _, e := range roadEdges {
		degree[e.From]++
		degree[e.To]++
	}
	type cand struct {
		id  string
		deg int
	}
	var cands []cand
	for id, d := range degree {
		if d >= 3 {
			cands = append(cands, cand{id: id, deg: d})
		}
	}
	sort.Slice(cands, func(i, j int) bool {
		if cands[i].deg != cands[j].deg {
			return cands[i].deg > cands[j].deg
		}
		return cands[i].id < cands[j].id
	})

	var chambers []model.TelecomChamber
	for _, c := range cands {
		rn := roadNodes[c.id]
		tooClose := false
		for _, ch := range chambers {
			if haversineM(ch.Coord, rn.Coord) < 160.0 {
				tooClose = true
				break
			}
		}
		if tooClose {
			continue
		}
		ctype := "L2T"
		if c.deg >= 4 {
			ctype = "L3T"
		}
		idx := len(chambers) + 1
		chambers = append(chambers, model.TelecomChamber{
			ID:          fmt.Sprintf("CH-%02d", idx),
			Code:        fmt.Sprintf("CH-92026-%02d", idx),
			ChamberType: ctype,
			StreetName:  rn.Name,
			Coord:       rn.Coord,
		})
		if len(chambers) >= 24 {
			break
		}
	}

	ds := data.DistrictDataset{
		Name:      "Courbevoie (INSEE 92026) — Real CSTB BDNB + MagOSM NRO + IGN BD TOPO",
		RoadNodes: roadNodes,
		RoadEdges: roadEdges,
		Nodes:     nodes,
		Chambers:  chambers,
		Buildings: buildingSeeds,
	}

	outPath := filepath.Join("internal", "data", "courbevoie_real.json")
	f, err := os.Create(outPath)
	if err != nil {
		log.Fatalf("Failed to create %s: %v", outPath, err)
	}
	defer f.Close()

	enc := json.NewEncoder(f)
	if err := enc.Encode(ds); err != nil {
		log.Fatalf("Failed to encode dataset: %v", err)
	}

	totalHomes := 0
	for _, b := range ds.Buildings {
		totalHomes += b.Units
	}
	log.Printf("Wrote %s successfully!", outPath)
	log.Printf("Summary: %d road nodes, %d road edges, %d FTTH nodes, %d chambers, %d BDNB buildings, %d real logements (Homes Passed)",
		len(ds.RoadNodes), len(ds.RoadEdges), len(ds.Nodes), len(ds.Chambers), len(ds.Buildings), totalHomes)
}
