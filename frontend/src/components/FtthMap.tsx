import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Building, FTTHCable, OTDRTraceResponse, PlanResponse } from '../types/ftth';
import type { StoryCamera } from './StoryTour';

interface FtthMapProps {
  plan: PlanResponse;
  mode: 'planner' | 'otdr';
  otdrTrace: OTDRTraceResponse | null;
  showChambers: boolean;
  showDrops: boolean;
  cameraTarget?: StoryCamera | null;
  onSelectBuilding: (b: Building) => void;
  onClickCableInOtdr: (cable: FTTHCable) => void;
}

const DARK_STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';

export function FtthMap({
  plan,
  mode,
  otdrTrace,
  showChambers,
  showDrops,
  cameraTarget,
  onSelectBuilding,
  onClickCableInOtdr,
}: FtthMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);

  const planRef = useRef(plan);
  planRef.current = plan;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const onSelectBuildingRef = useRef(onSelectBuilding);
  onSelectBuildingRef.current = onSelectBuilding;
  const onClickCableRef = useRef(onClickCableInOtdr);
  onClickCableRef.current = onClickCableInOtdr;

  // Initialize MapLibre GL JS 5 with clean React 19 StrictMode WebGL disposal
  useEffect(() => {
    if (!containerRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: DARK_STYLE_URL,
      center: [2.2545, 48.8980],
      zoom: 14.15,
      pitch: 46,
      bearing: -14,
      canvasContextAttributes: { antialias: true },
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    mapRef.current = map;

    map.on('load', () => {
      readyRef.current = true;

      map.addSource('ftth-buildings', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addSource('ftth-cables', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addSource('ftth-nodes', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addSource('ftth-chambers', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addSource('ftth-fault', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addSource('ftth-dispatch', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });

      // 3D Extruded Buildings tinted by Optical Budget or OTDR Blast Radius
      map.addLayer({
        id: 'buildings-3d',
        type: 'fill-extrusion',
        source: 'ftth-buildings',
        paint: {
          'fill-extrusion-color': ['get', 'color'],
          'fill-extrusion-height': ['get', 'heightM'],
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': 0.86,
        },
      });

      // Fiber Cables (outer glow + crisp core)
      map.addLayer({
        id: 'cables-glow',
        type: 'line',
        source: 'ftth-cables',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['get', 'glowWidth'],
          'line-opacity': 0.25,
          'line-blur': 3,
        },
      });

      map.addLayer({
        id: 'cables-core',
        type: 'line',
        source: 'ftth-cables',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['get', 'width'],
          'line-opacity': 0.95,
        },
      });

      // Dispatch dashed line from Fault -> Nearest Telecom Chamber
      map.addLayer({
        id: 'fault-dispatch-line',
        type: 'line',
        source: 'ftth-dispatch',
        paint: {
          'line-color': '#fbbf24',
          'line-width': 2.5,
          'line-dasharray': [2, 2],
        },
      });

      // Telecom Chambers (Chambres Télécom)
      map.addLayer({
        id: 'chambers-pts',
        type: 'circle',
        source: 'ftth-chambers',
        paint: {
          'circle-radius': 4,
          'circle-color': '#0f172a',
          'circle-stroke-color': '#fbbf24',
          'circle-stroke-width': 1.5,
        },
      });

      // Optical Nodes (NRO / SRO / PBO)
      map.addLayer({
        id: 'nodes-pts',
        type: 'circle',
        source: 'ftth-nodes',
        paint: {
          'circle-radius': ['get', 'radius'],
          'circle-color': ['get', 'color'],
          'circle-stroke-color': '#020617',
          'circle-stroke-width': 2,
        },
      });

      map.addLayer({
        id: 'nodes-labels',
        type: 'symbol',
        source: 'ftth-nodes',
        filter: ['in', ['get', 'type'], ['literal', ['NRO', 'SRO']]],
        layout: {
          'text-field': ['get', 'id'],
          'text-size': 11,
          'text-offset': [0, 1.4],
          'text-font': ['Noto Sans Bold'],
        },
        paint: {
          'text-color': '#f8fafc',
          'text-halo-color': '#020617',
          'text-halo-width': 1.6,
        },
      });

      // Pulsing OTDR Fault Marker
      map.addLayer({
        id: 'fault-halo',
        type: 'circle',
        source: 'ftth-fault',
        paint: {
          'circle-radius': 18,
          'circle-color': '#f43f5e',
          'circle-opacity': 0.28,
          'circle-stroke-color': '#fb7185',
          'circle-stroke-width': 2,
        },
      });

      map.addLayer({
        id: 'fault-core',
        type: 'circle',
        source: 'ftth-fault',
        paint: {
          'circle-radius': 6.5,
          'circle-color': '#f43f5e',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
        },
      });

      // Interactions
      map.on('click', 'buildings-3d', (e) => {
        const id = e.features?.[0]?.properties?.id;
        const found = planRef.current.buildings.find((b) => b.id === id);
        if (found) onSelectBuildingRef.current(found);
      });

      map.on('click', 'cables-core', (e) => {
        if (modeRef.current !== 'otdr') return;
        const id = e.features?.[0]?.properties?.id;
        const found = planRef.current.cables.find((c) => c.id === id);
        if (found && found.tier !== 'DROP') {
          onClickCableRef.current(found);
        }
      });

      map.on('mouseenter', 'buildings-3d', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'buildings-3d', () => {
        map.getCanvas().style.cursor = '';
      });
      map.on('mouseenter', 'cables-core', () => {
        if (modeRef.current === 'otdr') map.getCanvas().style.cursor = 'crosshair';
      });
      map.on('mouseleave', 'cables-core', () => {
        map.getCanvas().style.cursor = '';
      });

      syncLayers();
    });

    const syncLayers = () => {
      updateGeoJsonSources(map, planRef.current, modeRef.current, null, true, true);
    };

    return () => {
      readyRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Push live state updates into MapLibre GeoJSON sources
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    updateGeoJsonSources(map, plan, mode, otdrTrace, showChambers, showDrops);
  }, [plan, mode, otdrTrace, showChambers, showDrops]);

  // Choreograph smooth 3D camera transitions during StoryMap chapters
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cameraTarget) return;
    map.flyTo({
      center: cameraTarget.center,
      zoom: cameraTarget.zoom,
      pitch: cameraTarget.pitch,
      bearing: cameraTarget.bearing,
      duration: 1400,
      essential: true,
    });
  }, [cameraTarget]);

  return <div ref={containerRef} className="map-canvas" />;
}

function updateGeoJsonSources(
  map: maplibregl.Map,
  plan: PlanResponse,
  mode: 'planner' | 'otdr',
  otdrTrace: OTDRTraceResponse | null,
  showChambers: boolean,
  showDrops: boolean
) {
  const affectedBuildings = new Set(mode === 'otdr' && otdrTrace ? otdrTrace.affectedBuildingIds : []);
  const affectedCables = new Set(mode === 'otdr' && otdrTrace ? otdrTrace.affectedCableIds : []);
  const affectedNodes = new Set(mode === 'otdr' && otdrTrace ? otdrTrace.affectedNodeIds : []);

  const buildingFeatures = plan.buildings.map((b) => {
    let color = '#10b981'; // PASS emerald
    if (mode === 'otdr' && otdrTrace) {
      if (affectedBuildings.has(b.id)) {
        color = b.isCritical ? '#facc15' : '#f43f5e';
      } else {
        color = '#1e293b';
      }
    } else {
      if (b.isCritical) color = '#38bdf8';
      else if (b.budget.status === 'FAIL') color = '#f43f5e';
      else if (b.budget.status === 'MARGINAL') color = '#f59e0b';
    }
    return {
      type: 'Feature' as const,
      properties: { id: b.id, heightM: b.heightM, color },
      geometry: { type: 'Polygon' as const, coordinates: [b.footprint] },
    };
  });

  const cableFeatures = plan.cables
    .filter((c) => showDrops || c.tier !== 'DROP')
    .map((c) => {
      let color = c.tier === 'FEEDER' ? '#e879f9' : c.tier === 'DISTRIBUTION' ? '#22d3ee' : '#f59e0b';
      let width = c.tier === 'FEEDER' ? 4.2 : c.tier === 'DISTRIBUTION' ? 2.6 : 1.2;
      if (mode === 'otdr' && otdrTrace) {
        if (affectedCables.has(c.id)) {
          color = '#f43f5e';
          width = c.tier === 'FEEDER' ? 5.2 : c.tier === 'DISTRIBUTION' ? 3.4 : 1.6;
        } else {
          color = '#10b981';
          width = c.tier === 'FEEDER' ? 2.4 : 1.4;
        }
      }
      return {
        type: 'Feature' as const,
        properties: { id: c.id, tier: c.tier, color, width, glowWidth: width * 2.8 },
        geometry: { type: 'LineString' as const, coordinates: c.path },
      };
    });

  const nodeFeatures = plan.nodes.map((n) => {
    const isDown = mode === 'otdr' && otdrTrace && affectedNodes.has(n.id);
    const color = isDown
      ? '#f43f5e'
      : n.type === 'NRO'
        ? '#e879f9'
        : n.type === 'SRO'
          ? '#22d3ee'
          : '#f59e0b';
    const radius = n.type === 'NRO' ? 9 : n.type === 'SRO' ? 6.5 : 4;
    return {
      type: 'Feature' as const,
      properties: { id: n.id, type: n.type, color, radius },
      geometry: { type: 'Point' as const, coordinates: n.coord },
    };
  });

  const chamberFeatures = showChambers
    ? plan.chambers.map((ch) => ({
        type: 'Feature' as const,
        properties: { id: ch.id },
        geometry: { type: 'Point' as const, coordinates: ch.coord },
      }))
    : [];

  const faultFeatures =
    mode === 'otdr' && otdrTrace
      ? [
          {
            type: 'Feature' as const,
            properties: { cableCode: otdrTrace.cableCode },
            geometry: { type: 'Point' as const, coordinates: otdrTrace.faultCoord },
          },
        ]
      : [];

  const dispatchFeatures =
    mode === 'otdr' && otdrTrace
      ? [
          {
            type: 'Feature' as const,
            properties: {},
            geometry: {
              type: 'LineString' as const,
              coordinates: [otdrTrace.faultCoord, otdrTrace.nearestChamber.coord],
            },
          },
        ]
      : [];

  (map.getSource('ftth-buildings') as maplibregl.GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: buildingFeatures,
  });
  (map.getSource('ftth-cables') as maplibregl.GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: cableFeatures,
  });
  (map.getSource('ftth-nodes') as maplibregl.GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: nodeFeatures,
  });
  (map.getSource('ftth-chambers') as maplibregl.GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: chamberFeatures,
  });
  (map.getSource('ftth-fault') as maplibregl.GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: faultFeatures,
  });
  (map.getSource('ftth-dispatch') as maplibregl.GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: dispatchFeatures,
  });
}
