import { Stack, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import GymKioskScreen from "../components/GymKioskScreen";
import { loadAppMode } from "../lib/appModeStore";

export default function KioskRoute() {
  const [enabled, setEnabled] = useState<null | boolean>(null);
  const router = useRouter();

  useEffect(() => {
    let active = true;
    loadAppMode()
      .then((mode) => {
        if (!active) return;
        setEnabled(!!mode?.gymModeEnabled);
      })
      .catch(() => {
        if (!active) return;
        setEnabled(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (enabled === null) return null;

  if (!enabled) {
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <View style={{ flex: 1, backgroundColor: "#050509", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <Text style={{ color: "#EAF2FF", fontSize: 24, fontWeight: "900", marginBottom: 10, textAlign: "center" }}>
            Gym Mode Disabled
          </Text>
          <Text style={{ color: "#8EA0BD", fontSize: 14, textAlign: "center", lineHeight: 21, marginBottom: 22 }}>
            Kiosk and CCTV workflows are optional. Enable Gym Mode in Settings to access this screen.
          </Text>
          <TouchableOpacity
            onPress={() => router.replace("/(tabs)/settings")}
            style={{ backgroundColor: "#60A5FA", borderRadius: 12, paddingVertical: 12, paddingHorizontal: 18 }}
          >
            <Text style={{ color: "#000", fontWeight: "900" }}>Open Settings</Text>
          </TouchableOpacity>
        </View>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <GymKioskScreen />
    </>
  );
}
