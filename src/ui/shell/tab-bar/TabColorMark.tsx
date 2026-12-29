import { ColorMark } from "@/components/color-mark";
import { useHostColor } from "@/sidebar/host-colors";

export function TabColorMark({ hostId }: { hostId?: string }) {
  return <ColorMark color={useHostColor(hostId)} />;
}
