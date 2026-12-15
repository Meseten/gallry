import { Haptics, ImpactStyle } from '@capacitor/haptics';

export const isHapticsEnabled = (): boolean => localStorage.getItem('gallry_haptics') !== 'false';

export const tapHaptic = (style: ImpactStyle = ImpactStyle.Light) => {
  if (!isHapticsEnabled()) return;
  Haptics.impact({ style }).catch(() => {});
};
