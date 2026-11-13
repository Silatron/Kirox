import { useRouter } from "expo-router";
import GoalSetupScreen from "../components/GoalSetupScreen";

export default function GoalsScreen() {
  const router = useRouter();
  return <GoalSetupScreen onBack={() => router.back()} />;
}
