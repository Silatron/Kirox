// Home: "Your monthly review is ready" every 4 weeks, until it's been opened.
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Text, TouchableOpacity } from "react-native";
import { useTheme } from "../../contexts/ThemeContext";
import { progressReportStatus } from "../../lib/progressReport";

export default function ProgressReportCard() {
  const { theme } = useTheme();
  const router = useRouter();
  const [show, setShow] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      progressReportStatus()
        .then((s) => { if (alive) setShow(!!(s?.due || s?.unseen)); })
        .catch(() => {});
      return () => { alive = false; };
    }, [])
  );

  if (!show) return null;
  return (
    <TouchableOpacity
      onPress={() => { setShow(false); router.push("/progress"); }}
      activeOpacity={0.85}
      style={{ borderRadius: 18, borderWidth: 1, borderColor: theme.green + "55", backgroundColor: theme.green + "10", padding: 16, marginBottom: 12, gap: 4 }}
    >
      <Text style={{ color: theme.green, fontSize: 10, fontWeight: "900", letterSpacing: 1 }}>MONTHLY REVIEW</Text>
      <Text style={{ color: theme.text, fontSize: 16, fontWeight: "900" }}>Your progress review is ready</Text>
      <Text style={{ color: theme.muted, fontSize: 13, lineHeight: 18 }}>Four weeks of training, food and body numbers, where your goals stand, and next month's focus.</Text>
    </TouchableOpacity>
  );
}
