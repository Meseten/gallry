import { registerPlugin } from '@capacitor/core';

export interface AiLabel {
  label: string;
  confidence: number;
}

export interface GallryAIPlugin {
  isAvailable(): Promise<{ available: boolean }>;
  classifyImage(options: { path: string }): Promise<{ available: boolean; labels: AiLabel[] }>;
}

export const GallryAI = registerPlugin<GallryAIPlugin>('GallryAI');
