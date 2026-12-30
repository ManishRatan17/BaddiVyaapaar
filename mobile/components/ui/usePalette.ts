import { useColorScheme } from '@/components/useColorScheme';
import Colors, { type Palette } from '@/constants/Colors';

export function usePalette(): Palette {
  const scheme = useColorScheme();
  return Colors[scheme];
}
