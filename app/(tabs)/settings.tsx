import { useRouter } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useState } from 'react';
import { Modal } from 'react-native';
import LockScreen from '../../components/LockScreen.js';
import PlanSetupScreen from '../../components/PlanSetupScreen';
import SettingsScreen from '../../components/SettingsScreen.js';
import { loadAppMode, saveAppMode } from '../../lib/appModeStore';
import { factoryResetKirox, signOutKirox } from '../../lib/authLifecycle';

const PIN_KEY = 'kirox_user_pin';

export default function Settings() {
  const [planMode, setPlanMode] = useState<'combined' | 'nutrition' | null>(null);
  const [pinEnabled, setPinEnabled] = useState(false);
  const [showPinSetup, setShowPinSetup] = useState(false);
  const [gymModeEnabled, setGymModeEnabled] = useState(false);

  useEffect(() => {
    SecureStore.getItemAsync(PIN_KEY)
      .then(v => setPinEnabled(!!v))
      .catch(() => {});
    loadAppMode().then((mode) => setGymModeEnabled(!!mode?.gymModeEnabled)).catch(() => {});
  }, []);

  const handleRebuildWorkout = useCallback(() => {
    setPlanMode('combined');
  }, []);

  const handleRebuildNutrition = useCallback(() => {
    setPlanMode('nutrition');
  }, []);

  const handlePlanDone = useCallback(() => {
    setPlanMode(null);
  }, []);

  const handleSignOut = useCallback(async () => {
    await signOutKirox();
  }, []);

  const handleFactoryReset = useCallback(async () => {
    await factoryResetKirox();
  }, []);

  const handleSetupPin = useCallback(() => {
    setShowPinSetup(true);
  }, []);

  const handlePinSetupComplete = useCallback(() => {
    setPinEnabled(true);
    setShowPinSetup(false);
  }, []);

  const handleRemovePin = useCallback(async () => {
    await SecureStore.deleteItemAsync(PIN_KEY);
    setPinEnabled(false);
  }, []);

  const router = useRouter();
  const handleKioskMode = useCallback(() => {
    router.push('/kiosk');
  }, [router]);

  const handleGymModeEnabled = useCallback(async (enabled: boolean) => {
    setGymModeEnabled(enabled);
    await saveAppMode({ gymModeEnabled: enabled });
  }, []);

  return (
    <>
      {/* @ts-ignore — SettingsScreen is a JS module */}
      <SettingsScreen
        pinEnabled={pinEnabled}
        onSetupPin={handleSetupPin}
        onRemovePin={handleRemovePin}
        onRebuildWorkoutPlan={handleRebuildWorkout}
        onRebuildNutritionPlan={handleRebuildNutrition}
        onSignOut={handleSignOut}
        onFactoryReset={handleFactoryReset}
        onKioskMode={handleKioskMode}
        gymModeEnabled={gymModeEnabled}
        onGymModeEnabled={handleGymModeEnabled}
      />

      <Modal
        visible={planMode !== null}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={handlePlanDone}
      >
        {planMode !== null && (
          <PlanSetupScreen
            mode={planMode}
            onDone={handlePlanDone}
          />
        )}
      </Modal>

      <Modal
        visible={showPinSetup}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setShowPinSetup(false)}
      >
        <LockScreen
          mode="setup"
          onSetupComplete={handlePinSetupComplete}
        />
      </Modal>
    </>
  );
}
