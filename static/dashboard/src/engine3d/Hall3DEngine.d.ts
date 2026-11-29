export type HallViewMode = 'cad' | 'thermal' | 'power';
export type HallCameraPreset = 'overview' | 'zone-b' | 'crac-02' | 'top' | 'zone-a';

export interface ProjectedLabel {
  id: string;
  x: number;
  y: number;
  visible: boolean;
  depth: number;
}

export interface Hall3DEngineOptions {
  onHover?: (id: string | null) => void;
  onSelect?: (id: string) => void;
  onProjectLabels?: (labels: ProjectedLabel[]) => void;
}

export declare class Hall3DEngine {
  constructor(canvas: HTMLCanvasElement, options?: Hall3DEngineOptions);
  setData(state: unknown, blast: unknown, selectedId?: string | null): void;
  setViewMode(mode: HallViewMode | string): void;
  setCameraPreset(preset: HallCameraPreset | string): void;
  resize(): void;
  destroy(): void;
}
