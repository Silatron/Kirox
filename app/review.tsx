import { useRouter } from "expo-router";
import WeeklyReviewScreen from "../components/WeeklyReviewScreen";

export default function ReviewScreen() {
  const router = useRouter();
  return (
    <WeeklyReviewScreen
      onBack={() => router.back()}
      onOpenPlanner={() => router.push("/(tabs)/calendar")}
      onOpenGoals={() => router.push("/goals")}
    />
  );
}
