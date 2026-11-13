import { Stack, useRouter } from "expo-router";
import GymCheckInSetupScreen from "../components/faceId/GymCheckInSetupScreen";

/** Member side of gym face check-in (join a gym, set up / remove face check-in). */
export default function GymCheckInRoute() {
  const router = useRouter();
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <GymCheckInSetupScreen
        onClose={() => {
          if (router.canGoBack()) router.back();
          else router.replace("/(tabs)/settings");
        }}
      />
    </>
  );
}
