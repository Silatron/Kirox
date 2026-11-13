import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import MorningBriefing from "../components/MorningBriefing";
import { useTheme } from "../contexts/ThemeContext";

export default function MorningScreen() {
  const router = useRouter();
  const { theme } = useTheme();

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }} edges={["top"]}>
      <MorningBriefing
        onOpenPlanner={() => router.push("/(tabs)/calendar")}
        onOpenGoalDetails={() => router.push("/goals")}
        onOpenProgress={() => router.push("/(tabs)/health")}
      />
    </SafeAreaView>
  );
}
