import { Redirect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import AuthScreen from '../components/AuthScreen.js';
import ConversationalOnboardingScreen from '../components/ConversationalOnboardingScreen.js';
import KiroxAvatar from '../components/KiroxAvatar';
import PlanSetupScreen from '../components/PlanSetupScreen.js';
import { loadPlanSetup } from '../components/workoutStore.js';
import { AppColors } from '../constants/theme';
import { handleAuthStateChange } from '../lib/authLifecycle';
import { clearOnboardingDraft } from '../lib/onboardingStore';
import { supabase } from '../lib/supabase';

const KIROX_LOGO = require('../assets/kirox-logo.png.png');

const BG = AppColors.bg;

type OnboardStep = 'loading' | 'auth' | 'conversation' | 'plan' | 'done' | 'setup_error';

export default function Root() {
  const [step, setStep] = useState<OnboardStep>('loading');
  const [prefillSetup, setPrefillSetup] = useState<any>(null);
  const [setupError, setSetupError] = useState('');
  const [retryToken, setRetryToken] = useState(0);

  const retrySetupLoad = useCallback(() => {
    setSetupError('');
    setStep('loading');
    setRetryToken((n) => n + 1);
  }, []);

  useEffect(() => {
    let mounted = true;

    async function checkUser(session: any) {
      if (!session) { if (mounted) setStep('auth'); return; }
      // Ensure this user is discoverable by email in the DM search
      supabase.from('profiles').upsert(
        { user_id: session.user.id, email: session.user.email, profile_json: {} },
        { onConflict: 'user_id', ignoreDuplicates: true }
      ).then(() => {}).catch((e) => {
        console.log('profiles upsert failed', e?.message || e);
      });
      try {
        const setup = await loadPlanSetup();
        const hasSetup = setup != null && Object.keys(setup).length > 1;
        if (mounted) {
          setSetupError('');
          setStep(hasSetup ? 'done' : 'conversation');
        }
      } catch (e) {
        console.log('loadPlanSetup failed', e?.message || e);
        if (mounted) {
          setSetupError(String(e?.message || e || 'Could not load your plan setup.'));
          setStep('setup_error');
        }
      }
    }

    supabase.auth.getSession().then(({ data }) => {
      checkUser(data?.session ?? null);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      handleAuthStateChange(event, session);
      if (mounted) checkUser(session);
    });

    return () => { mounted = false; subscription.unsubscribe(); };
  }, [retryToken]);

  if (step === 'loading') {
    return (
      <View style={styles.center}>
        <Image source={KIROX_LOGO} style={styles.loadingLogo} resizeMode="contain" />
        <KiroxAvatar size={72} expression="idle" />
        <ActivityIndicator size="large" color={AppColors.accent} style={{ marginTop: 20 }} />
      </View>
    );
  }

  if (step === 'setup_error') {
    return (
      <View style={styles.center}>
        <Image source={KIROX_LOGO} style={styles.loadingLogo} resizeMode="contain" />
        <Text style={styles.errorTitle}>Could not load your setup</Text>
        <Text style={styles.errorBody}>
          {setupError || 'Something went wrong while checking your plan. Check your connection and try again.'}
        </Text>
        <TouchableOpacity style={styles.retryBtn} onPress={retrySetupLoad} activeOpacity={0.85}>
          <Text style={styles.retryBtnText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (step === 'auth') return <AuthScreen />;

  if (step === 'conversation') {
    return (
      <ConversationalOnboardingScreen
        onComplete={(result) => {
          setPrefillSetup(result?.initialState || null);
          setStep('plan');
        }}
        onUseWizard={async () => {
          await clearOnboardingDraft().catch(() => {});
          setPrefillSetup(null);
          setStep('plan');
        }}
      />
    );
  }

  if (step === 'plan') {
    return (
      <PlanSetupScreen
        mode="combined"
        initialState={prefillSetup}
        initialStep={prefillSetup ? 'finish' : null}
        onDone={async (result) => {
          if (result?.ok) {
            await clearOnboardingDraft().catch(() => {});
            setStep('done');
            return;
          }
          setStep('conversation');
        }}
      />
    );
  }

  return <Redirect href="/(tabs)" />;
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    backgroundColor: BG,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    paddingHorizontal: 28,
  },
  loadingLogo: {
    width: 200,
    height: 100,
  },
  errorTitle: {
    color: AppColors.text,
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  errorBody: {
    color: AppColors.muted ?? '#9aa7bd',
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  retryBtn: {
    marginTop: 8,
    backgroundColor: AppColors.accent,
    paddingHorizontal: 28,
    paddingVertical: 12,
    borderRadius: 12,
  },
  retryBtnText: {
    color: '#041018',
    fontWeight: '700',
    fontSize: 15,
  },
});
