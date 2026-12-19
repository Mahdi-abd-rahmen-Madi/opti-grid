package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"sort"
	"sync"
	"time"

	"github.com/Mahdi-abd-rahmen-Madi/optigrid/backend/internal/engine"
	"github.com/Mahdi-abd-rahmen-Madi/optigrid/backend/internal/model"
	"github.com/Mahdi-abd-rahmen-Madi/optigrid/backend/internal/store"
)

type metricsTracker struct {
	mu          sync.Mutex
	startedAt   time.Time
	totalReqs   int64
	lastMs      float64
	latenciesMs []float64
}

func (m *metricsTracker) record(ms float64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.totalReqs++
	m.lastMs = ms
	if len(m.latenciesMs) >= 512 {
		m.latenciesMs = m.latenciesMs[1:]
	}
	m.latenciesMs = append(m.latenciesMs, ms)
}

func (m *metricsTracker) snapshot(mode string) model.MetricsResponse {
	m.mu.Lock()
	defer m.mu.Unlock()
	cp := make([]float64, len(m.latenciesMs))
	copy(cp, m.latenciesMs)
	sort.Float64s(cp)
	p50, p95 := 0.0, 0.0
	if len(cp) > 0 {
		p50 = cp[int(float64(len(cp)-1)*0.50)]
		p95 = cp[int(float64(len(cp)-1)*0.95)]
	}
	return model.MetricsResponse{
		EngineMode:    mode,
		TotalRequests: m.totalReqs,
		P50LatencyMs:  p50,
		P95LatencyMs:  p95,
		LastComputeMs: m.lastMs,
		UptimeSeconds: int64(time.Since(m.startedAt).Seconds()),
	}
}

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	engineMode := "go-memory"
	var pgStore *store.PostGISStore
	if dsn := os.Getenv("DATABASE_URL"); dsn != "" {
		if s, err := store.Connect(dsn); err == nil {
			pgStore = s
			engineMode = "go-postgis"
			defer pgStore.Close()
			log.Println("Connected to PostGIS database")
		} else {
			log.Printf("PostGIS unavailable (%v); running in standalone Go spatial engine mode", err)
		}
	}

	eng := engine.NewEngine(engineMode)
	if pgStore != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
		if err := pgStore.SeedPlan(ctx, eng.ComputePlan(engine.DefaultPlanConfig())); err != nil {
			log.Printf("Warning: PostGIS seed skipped: %v", err)
		} else {
			log.Println("Seeded Courbevoie real BDNB + NRO + IGN FTTH topology into PostGIS")
		}
		cancel()
	}

	tracker := &metricsTracker{startedAt: time.Now()}
	mux := http.NewServeMux()

	mux.HandleFunc("/api/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"status":     "ok",
			"service":    "optigrid-backend",
			"engineMode": engineMode,
		})
	})

	mux.HandleFunc("/api/metrics", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, tracker.snapshot(engineMode))
	})

	mux.HandleFunc("/api/plan", func(w http.ResponseWriter, r *http.Request) {
		cfg := engine.DefaultPlanConfig()
		if r.Method == http.MethodPost {
			_ = json.NewDecoder(r.Body).Decode(&cfg)
		}
		res := eng.ComputePlan(cfg)
		tracker.record(res.ComputeTimeMs)
		writeJSON(w, http.StatusOK, res)
	})

	mux.HandleFunc("/api/otdr/trace", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST required"})
			return
		}
		var req model.OTDRTraceRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON payload"})
			return
		}
		res, err := eng.TraceOTDRFault(req)
		if err != nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
			return
		}
		if pgStore != nil && res.TotalSpanLengthM > 0 {
			if pt, pgErr := pgStore.InterpolateCablePoint(r.Context(), req.CableID, res.FaultDistanceM/res.TotalSpanLengthM); pgErr == nil {
				res.FaultCoord = pt
			}
		}
		tracker.record(res.ComputeTimeMs)
		writeJSON(w, http.StatusOK, res)
	})

	mux.HandleFunc("/api/export/gracethd", func(w http.ResponseWriter, r *http.Request) {
		cfg := engine.DefaultPlanConfig()
		w.Header().Set("Content-Disposition", `attachment; filename="optigrid-gracethd-export.json"`)
		writeJSON(w, http.StatusOK, eng.ExportGraceTHD(cfg))
	})

	handler := withCORS(mux)
	log.Printf("OptiGrid Go backend listening on :%s (mode=%s)", port, engineMode)
	if err := http.ListenAndServe(":"+port, handler); err != nil {
		log.Fatal(err)
	}
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}
