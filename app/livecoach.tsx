import { useRouter } from "expo-router";
import ActiveWorkoutScreen from "../components/ActiveWorkoutScreen";

/**
 * Live Coach route — reuses Active Workout with camera / vision coaching.
 * (Dedicated LiveCoachScreen feature module not yet in-tree.)
 */
export default function LiveCoachRoute() {
  const router = useRouter();
  return (
    <ActiveWorkoutScreen
      onExit={() => {
        if (router.canGoBack()) router.back();
        else router.replace("/(tabs)/workout");
      }}
    />
  );
}
