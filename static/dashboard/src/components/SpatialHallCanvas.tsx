import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BlastRadiusResult, FacilityState, RackImpact } from '../../../../src/types';
import { Hall3DEngine } from '../engine3d/Hall3DEngine';

export type HallViewMode = 'cad' | 'thermal' | 'power';
export type HallCameraPreset = 'overview' | 'zone-b' | 'crac-02' | 'top';

export interface ProjectedLabel {
  id: string;
  x: number;
  y: number;
  visible: boolean;
  depth: number;
}

interface Props {
  state: FacilityState;
  blast: BlastRadiusResult;
  selectedId: string | null;
  onSelect: (id: string) => void;
  notice?: string;
  noticeError?: boolean;
}

interface PinDescriptor {
  id: string;
  subText: string;
  tone: 'nominal' | 'warn' | 'crit';
  priority: number;
}

export const SpatialHallCanvas: React.FC<Props> = ({
  state,
  blast,
  selectedId,
  onSelect,
  notice,
  noticeError,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<Hall3DEngine | null>(null);
  const pinElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const latestLabelsRef = useRef<ProjectedLabel[]>([]);
  const pinPriorityRef = useRef<Map<string, number>>(new Map());

  const [viewMode, setViewMode] = useState<HallViewMode>('cad');
  const [cameraPreset, setCameraPreset] = useState<HallCameraPreset>('overview');
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const impactMap = useMemo(() => {
    return new Map<string, RackImpact>(blast.rackImpacts.map((ri) => [ri.rackId, ri]));
  }, [blast.rackImpacts]);

  const pinDescriptors = useMemo<PinDescriptor[]>(() => {
    const items: PinDescriptor[] = [];

    for (const p of state.powerBuses) {
      const down = p.status !== 'nominal';
      items.push({
        id: p.id,
        subText: down ? 'FAULT' : `${p.ratedCapacityKw}kW`,
        tone: down ? 'crit' : 'nominal',
        priority: selectedId === p.id ? 4 : hoveredId === p.id ? 3 : down ? 2 : 1,
      });
    }

    for (const c of state.coolingUnits) {
      const down = c.status !== 'nominal';
      items.push({
        id: c.id,
        subText: down ? 'OFFLINE' : `${c.supplyTempC.toFixed(1)}°C`,
        tone: down ? 'crit' : 'nominal',
        priority: selectedId === c.id ? 4 : hoveredId === c.id ? 3 : down ? 2 : 1,
      });
    }

    for (const rk of state.racks) {
      const imp = impactMap.get(rk.id);
      const isCrit = imp?.severity === 'critical';
      const isWarn = imp?.severity === 'warning';
      const temp = (imp?.projectedInletTempC ?? rk.baseInletTempC).toFixed(1);
      const kw = imp?.effectivePowerKw ?? rk.basePowerKw;

      let subText = `${temp}°C`;
      if (viewMode === 'power') {
        const feedTag =
          imp?.powerRedundancy === 'OVERLOADED'
            ? 'Overloaded'
            : imp?.powerRedundancy === 'SINGLE_CORDED'
            ? '1-BUS'
            : `${kw}kW`;
        subText = feedTag;
      } else if (imp?.throttleEtaMinutes) {
        subText = `${temp}°C · ${imp.throttleEtaMinutes}m`;
      }

      items.push({
        id: rk.id,
        subText,
        tone: isCrit ? 'crit' : isWarn ? 'warn' : 'nominal',
        priority:
          selectedId === rk.id ? 4 : hoveredId === rk.id ? 3 : isCrit ? 2.5 : isWarn ? 2 : 1,
      });
    }

    return items;
  }, [state, impactMap, selectedId, hoveredId, viewMode]);

  const applyLabelPositions = useCallback((labels: ProjectedLabel[]) => {
    const stageEl = stageRef.current;
    if (!stageEl || labels.length === 0) return;
    const w = stageEl.clientWidth;
    const h = stageEl.clientHeight;
    if (w <= 0 || h <= 0) return;

    const prioMap = pinPriorityRef.current;
    const sorted = [...labels].sort((a, b) => {
      const pa = prioMap.get(a.id) ?? 1;
      const pb = prioMap.get(b.id) ?? 1;
      if (pb !== pa) return pb - pa;
      return a.depth - b.depth;
    });

    const placedBoxes: Array<{ x: number; y: number; prio: number }> = [];

    for (const lbl of sorted) {
      const el = pinElsRef.current.get(lbl.id);
      if (!el) continue;

      const prio = prioMap.get(lbl.id) ?? 1;
      const inBounds = lbl.visible && lbl.x >= 38 && lbl.x <= w - 38 && lbl.y >= 68 && lbl.y <= h - 88;

      if (!inBounds) {
        el.style.opacity = '0';
        continue;
      }

      let drawY = lbl.y;
      let occluded = false;

      for (const box of placedBoxes) {
        const dx = Math.abs(lbl.x - box.x);
        const dy = Math.abs(drawY - box.y);
        if (dx < 76 && dy < 19) {
          if (prio >= 2) {
            drawY = drawY <= box.y ? box.y - 20 : box.y + 20;
          } else {
            occluded = true;
            break;
          }
        }
      }

      if (occluded) {
        el.style.opacity = '0.14';
      } else {
        el.style.opacity = '1';
        placedBoxes.push({ x: lbl.x, y: drawY, prio });
      }

      const zOrder = Math.max(1, Math.min(99, Math.round(prio * 20 + (30 - lbl.depth))));
      el.style.zIndex = String(zOrder);
      el.style.transform = `translate3d(${lbl.x.toFixed(1)}px, ${drawY.toFixed(1)}px, 0)`;
    }
  }, []);

  useLayoutEffect(() => {
    const map = new Map<string, number>();
    for (const p of pinDescriptors) {
      map.set(p.id, p.priority);
    }
    pinPriorityRef.current = map;
    if (latestLabelsRef.current.length > 0) {
      applyLabelPositions(latestLabelsRef.current);
    }
  }, [pinDescriptors, applyLabelPositions]);

  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    const engine = new Hall3DEngine(canvas, {
      onHover: (id: string | null) => {
        setHoveredId((prev) => (prev === id ? prev : id));
        canvas.style.cursor = id ? 'pointer' : 'grab';
      },
      onSelect: (id: string) => {
        if (id) onSelectRef.current(id);
      },
      onProjectLabels: (labels: ProjectedLabel[]) => {
        latestLabelsRef.current = labels;
        applyLabelPositions(labels);
      },
    });

    engineRef.current = engine;
    engine.resize();

    const ro = new ResizeObserver(() => {
      engine.resize();
    });
    ro.observe(stage);

    return () => {
      ro.disconnect();
      engine.destroy();
      engineRef.current = null;
    };
  }, [applyLabelPositions]);

  useEffect(() => {
    engineRef.current?.setData(state, blast, selectedId);
  }, [state, blast, selectedId]);

  const handleViewMode = (mode: HallViewMode) => {
    setViewMode(mode);
    engineRef.current?.setViewMode(mode);
  };

  const handleCameraPreset = (preset: HallCameraPreset) => {
    setCameraPreset(preset);
    engineRef.current?.setCameraPreset(preset);
  };

  return (
    <div ref={stageRef} className="webgl-stage">
      <canvas ref={canvasRef} className="webgl-canvas" />

      {/* Top-Left Floating Viewport Mode Switcher + Conditional Thermal/Power Legend */}
      <div className="hud-top-left">
        <div className="hud-pill">
          <span className="hud-pill-label">View</span>
          <button
            type="button"
            className={`seg-btn mono ${viewMode === 'cad' ? 'active' : ''}`}
            onClick={() => handleViewMode('cad')}
          >
            Model
          </button>
          <button
            type="button"
            className={`seg-btn mono ${viewMode === 'thermal' ? 'active-warn' : ''}`}
            onClick={() => handleViewMode('thermal')}
          >
            Thermal
          </button>
          <button
            type="button"
            className={`seg-btn mono ${viewMode === 'power' ? 'active-accent' : ''}`}
            onClick={() => handleViewMode('power')}
          >
            Power
          </button>
        </div>

        {viewMode === 'thermal' && (
          <div className="flir-scale-pill mono">
            <span className="legend-strong">Inlet temperature</span>
            <span>20°C</span>
            <div className="flir-bar" />
            <span>28°C</span>
            <span className="legend-strong">35°C</span>
          </div>
        )}

        {viewMode === 'power' && (
          <div className="power-legend-pill mono">
            <span className="legend-item">
              <span className="dot dot-nominal" />
              Fed from A and B
            </span>
            <span className="legend-item">
              <span className="dot dot-warn" />
              Single feed
            </span>
            <span className="legend-item">
              <span className="dot dot-crit" />
              Overloaded
            </span>
          </div>
        )}
      </div>

      {/* Top-Right Camera Preset Bar + Navigation Hint */}
      <div className="hud-top-right">
        <div className="hud-pill">
          <span className="hud-pill-label">Camera</span>
          <button
            type="button"
            className={`seg-btn ${cameraPreset === 'overview' ? 'active' : ''}`}
            onClick={() => handleCameraPreset('overview')}
          >
            Overview
          </button>
          <button
            type="button"
            className={`seg-btn ${cameraPreset === 'zone-b' ? 'active' : ''}`}
            onClick={() => handleCameraPreset('zone-b')}
          >
            Zone B
          </button>
          <button
            type="button"
            className={`seg-btn ${cameraPreset === 'crac-02' ? 'active' : ''}`}
            onClick={() => handleCameraPreset('crac-02')}
          >
            CRAC-02
          </button>
          <button
            type="button"
            className={`seg-btn ${cameraPreset === 'top' ? 'active' : ''}`}
            onClick={() => handleCameraPreset('top')}
          >
            Top
          </button>
        </div>
        <div className="hud-hint mono">Drag to orbit · Scroll to zoom</div>
      </div>

      {notice && (
        <div className={`hud-notice-banner mono ${noticeError ? 'error' : ''}`} role="status">
          {noticeError ? `⚠ ${notice}` : notice}
        </div>
      )}

      {/* 3D-Anchored Precision HTML Callout Pins */}
      <div className="pin-layer">
        {pinDescriptors.map((pin) => {
          const isSel = selectedId === pin.id;
          const isHov = hoveredId === pin.id;
          const toneCls =
            pin.tone === 'crit' ? 'pin-crit' : pin.tone === 'warn' ? 'pin-warn' : '';
          return (
            <div
              key={pin.id}
              ref={(el) => {
                if (el) pinElsRef.current.set(pin.id, el);
                else pinElsRef.current.delete(pin.id);
              }}
              className="pin-anchor"
              style={{ opacity: 0 }}
            >
              <div
                className={`pin-card mono ${toneCls} ${isSel ? 'pin-selected' : ''} ${
                  isHov ? 'pin-hovered' : ''
                } ${pin.id.startsWith('RACK-') ? 'pin-rack' : ''}`}
              >
                <span>{pin.id}</span>
                <span className="pin-sep">·</span>
                <span className="pin-sub">{pin.subText}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
