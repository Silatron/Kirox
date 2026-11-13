import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../contexts/ThemeContext';
import { clearOnboardingDraft, loadOnboardingDraft, saveOnboardingDraft } from '../lib/onboardingStore';
import { supabase } from '../lib/supabase';
import KiroxAvatar from './KiroxAvatar';

const GOAL_OPTIONS = ['Fat loss', 'Build muscle', 'Strength', 'Endurance', 'Body Recomp', 'Maintenance'];
const SEX_OPTIONS = ['Male', 'Female', 'Other'];
const TRAINING_DAY_OPTIONS = ['2', '3', '4', '5', '6'];
const EQUIPMENT_OPTIONS = ['Full gym', 'Home gym', 'Dumbbells', 'Barbell', 'Bodyweight'];
const DIET_OPTIONS = ['Balanced', 'High Protein', 'Vegetarian', 'Vegan', 'Low Carb', 'Keto'];
const TIMEFRAME_OPTIONS = [
  { label: '8 weeks', value: '8' },
  { label: '12 weeks', value: '12' },
  { label: '16 weeks', value: '16' },
  { label: '24 weeks', value: '24' },
];

function cleanText(value, fallback = '') {
  const text = String(value ?? '').trim();
  return text || fallback;
}

function n(value, fallback = 0) {
  const parsed = Number(String(value ?? '').trim().replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function inferGoalFromText(text) {
  const source = String(text || '').toLowerCase();
  if (/(pregnan|baby|trimester)/.test(source)) return 'Pregnancy';
  if (/(run|running|5k|10k|marathon|cardio|endurance)/.test(source)) return 'Endurance';
  if (/(strength|stronger|bench|squat|deadlift|powerlift)/.test(source)) return 'Strength';
  if (/(recomp|leaner and stronger|lose fat and build muscle)/.test(source)) return 'Body Recomp';
  if (/(lose|fat loss|cut|weight loss|lean out|drop weight)/.test(source)) return 'Fat loss';
  if (/(muscle|bigger|size|hypertrophy|bulk)/.test(source)) return 'Build muscle';
  if (/(maintain|maintenance|stay where i am)/.test(source)) return 'Maintenance';
  return 'Build muscle';
}

function inferSpecificGoalPreset(goalText, goal) {
  const source = `${goalText || ''} ${goal || ''}`.toLowerCase();
  if (/(5k|10k|run|running|marathon|endurance)/.test(source)) return 'runner';
  if (/(powerlift|bench|squat|deadlift|strength)/.test(source)) return 'powerlifter';
  if (/(bodybuild|size|hypertrophy|muscle)/.test(source)) return 'bodybuilder';
  if (/(sport|athlete|athletic|performance)/.test(source)) return 'athlete';
  return 'general';
}

function inferSplit(goal, trainingDays) {
  const days = n(trainingDays, 4);
  if (String(goal) === 'Endurance') return days <= 3 ? 'Full Body' : 'Upper / Lower';
  if (days <= 3) return 'Full Body';
  if (days === 4) return 'Upper / Lower';
  return 'Push / Pull / Legs';
}

function buildAiBrief(answers, bodyScan) {
  const scanParts = ['front', 'side', 'back'].filter((slot) => !!bodyScan?.[slot]);
  const lines = [
    cleanText(answers.goalText),
    cleanText(answers.barrier) ? `Main challenge: ${cleanText(answers.barrier)}.` : '',
    cleanText(answers.trainingDays) ? `Can train ${answers.trainingDays} days per week.` : '',
    cleanText(answers.equipment) ? `Reliable equipment: ${answers.equipment}.` : '',
    cleanText(answers.dietStyle) ? `Preferred diet style: ${answers.dietStyle}.` : '',
    scanParts.length ? `Body scan started with ${scanParts.join(', ')} photo${scanParts.length === 1 ? '' : 's'}.` : 'Body scan skipped for now.',
  ].filter(Boolean);
  return lines.join(' ');
}

function buildSummary(answers, bodyScan) {
  const scanParts = ['front', 'side', 'back'].filter((slot) => !!bodyScan?.[slot]);
  return {
    primaryGoal: cleanText(answers.goal, inferGoalFromText(answers.goalText)),
    timeframe: cleanText(answers.timeframeWeeks) ? `${answers.timeframeWeeks} weeks` : 'Flexible',
    training: cleanText(answers.trainingDays) ? `${answers.trainingDays} days per week` : 'Not set yet',
    equipment: cleanText(answers.equipment, 'Flexible'),
    challenge: cleanText(answers.barrier, 'Still to refine'),
    bodyScan: scanParts.length ? `${scanParts.length}/3 photos added` : 'Skipped for now',
  };
}

function buildInitialState(answers, bodyScan, userName, authEmail) {
  const goal = cleanText(answers.goal, inferGoalFromText(answers.goalText));
  return {
    userName: cleanText(userName),
    authEmail: cleanText(authEmail),
    goal,
    sex: cleanText(answers.sex, 'Male'),
    age: cleanText(answers.age, '28'),
    height: cleanText(answers.height, '175'),
    weight: cleanText(answers.weight, '80'),
    activity: 'Moderate',
    trainingDays: cleanText(answers.trainingDays, '4'),
    split: inferSplit(goal, answers.trainingDays),
    equipment: cleanText(answers.equipment, 'Full gym'),
    dietStyle: cleanText(answers.dietStyle, 'Balanced'),
    timeframeWeeks: cleanText(answers.timeframeWeeks),
    targetWeight: goal === 'Fat loss' || goal === 'Body Recomp' ? cleanText(answers.targetWeight) : '',
    aiBrief: buildAiBrief(answers, bodyScan),
    specificGoalPreset: inferSpecificGoalPreset(answers.goalText, goal),
    specificGoalText: cleanText(answers.goalText),
    barriers: cleanText(answers.barrier) ? [cleanText(answers.barrier)] : [],
    bodyScan,
  };
}

function makeFlow(answers, authName) {
  const name = cleanText(authName, 'there');
  const flow = [
    {
      key: 'goalText',
      prompt: `Hi ${name}, what would you like to achieve over the next 6 months?`,
      type: 'text',
      placeholder: 'Lose weight and get stronger',
    },
    {
      key: 'goal',
      prompt: 'If you had to pick one primary direction right now, which matters most?',
      type: 'options',
      options: GOAL_OPTIONS,
    },
    {
      key: 'timeframeWeeks',
      prompt: 'What timeline should I plan around first?',
      type: 'options',
      options: TIMEFRAME_OPTIONS,
    },
  ];

  if (String(answers.goal) === 'Fat loss' || String(answers.goal) === 'Body Recomp') {
    flow.push({
      key: 'targetWeight',
      prompt: 'What target weight in kg would make you genuinely happy?',
      type: 'number',
      placeholder: '72',
    });
  }

  flow.push(
    { key: 'sex', prompt: 'What sex should I plan from?', type: 'options', options: SEX_OPTIONS },
    { key: 'age', prompt: 'How old are you?', type: 'number', placeholder: '28' },
    { key: 'height', prompt: 'What is your height in cm?', type: 'number', placeholder: '175' },
    { key: 'weight', prompt: 'What is your current weight in kg?', type: 'number', placeholder: '80' },
    { key: 'trainingDays', prompt: 'How many days per week can you realistically train?', type: 'options', options: TRAINING_DAY_OPTIONS },
    { key: 'equipment', prompt: 'What equipment do you reliably have access to?', type: 'options', options: EQUIPMENT_OPTIONS },
    { key: 'dietStyle', prompt: 'What eating style fits you best right now?', type: 'options', options: DIET_OPTIONS },
    { key: 'barrier', prompt: 'What usually gets in the way when plans fall apart?', type: 'text', placeholder: 'Evening snacking, travel, low energy...' },
    { key: 'bodyScan', prompt: 'Body scan is optional, but it helps with visible progress. Want to add front, side, and back photos now?', type: 'bodyScan' },
    { key: 'summary', prompt: `Here is what I have learned about you, ${name}.`, type: 'summary' },
  );

  return flow;
}

function answerTextForStep(step, value, answers, bodyScan) {
  if (step.key === 'bodyScan') {
    const parts = ['front', 'side', 'back'].filter((slot) => !!bodyScan?.[slot]);
    return parts.length ? `Added ${parts.join(', ')} body scan photo${parts.length === 1 ? '' : 's'}.` : 'Skipping body scan for now.';
  }
  if (step.key === 'timeframeWeeks') return `${value} weeks`;
  if (step.key === 'targetWeight') return `${value} kg`;
  return cleanText(value, cleanText(answers?.[step.key]));
}

export default function ConversationalOnboardingScreen({ onComplete, onUseWizard }) {
  const { theme } = useTheme();
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [hydrated, setHydrated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [messages, setMessages] = useState([]);
  const [answers, setAnswers] = useState({
    goalText: '',
    goal: '',
    timeframeWeeks: '12',
    targetWeight: '',
    sex: 'Male',
    age: '',
    height: '',
    weight: '',
    trainingDays: '4',
    equipment: 'Full gym',
    dietStyle: 'Balanced',
    barrier: '',
  });
  const [bodyScan, setBodyScan] = useState({ front: null, side: null, back: null, completedAt: null });
  const [input, setInput] = useState('');
  const scrollRef = useRef(null);

  const flow = useMemo(() => makeFlow(answers, authName), [answers, authName]);
  const currentStep = flow[stepIndex];
  const summary = useMemo(() => buildSummary(answers, bodyScan), [answers, bodyScan]);

  useEffect(() => {
    let alive = true;
    (async () => {
      let resolvedAuthName = '';
      try {
        const { data } = await supabase.auth.getUser();
        if (!alive) return;
        const email = cleanText(data?.user?.email);
        resolvedAuthName = cleanText(data?.user?.user_metadata?.display_name || email.split('@')[0].replace(/[._-]+/g, ' '));
        setAuthEmail(email);
        setAuthName(resolvedAuthName);
      } catch {}

      try {
        const draft = await loadOnboardingDraft();
        if (!alive) return;
        if (draft) {
          setStepIndex(n(draft.stepIndex, 0));
          setMessages(Array.isArray(draft.messages) ? draft.messages : []);
          setAnswers((prev) => ({ ...prev, ...(draft.answers || {}) }));
          if (draft.bodyScan && typeof draft.bodyScan === 'object') {
            setBodyScan({ front: null, side: null, back: null, completedAt: null, ...draft.bodyScan });
          }
          setInput(cleanText(draft.input));
          setHydrated(true);
          return;
        }
      } catch {}

      setHydrated(true);
      setMessages([{ role: 'coach', text: makeFlow({}, resolvedAuthName)[0].prompt }]);
    })();

    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    saveOnboardingDraft({ stepIndex, messages, answers, bodyScan, input }).catch(() => {});
  }, [hydrated, stepIndex, messages, answers, bodyScan, input]);

  useEffect(() => {
    if (!hydrated) return;
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
  }, [messages, stepIndex, hydrated]);

  const advance = useCallback((step, rawValue, nextAnswers, nextBodyScan) => {
    const answerText = answerTextForStep(step, rawValue, nextAnswers, nextBodyScan);
    const nextIndex = Math.min(stepIndex + 1, flow.length - 1);
    const nextStep = flow[nextIndex];
    const nextMessages = [
      ...messages,
      { role: 'user', text: answerText },
      ...(nextStep ? [{ role: 'coach', text: nextStep.prompt }] : []),
    ];
    setMessages(nextMessages);
    setStepIndex(nextIndex);
    setInput('');
  }, [flow, messages, stepIndex]);

  const submitText = useCallback(() => {
    if (!currentStep || (currentStep.type !== 'text' && currentStep.type !== 'number')) return;
    const value = cleanText(input);
    if (!value) return;
    const nextAnswers = { ...answers, [currentStep.key]: value };
    if (currentStep.key === 'goalText' && !cleanText(nextAnswers.goal)) {
      nextAnswers.goal = inferGoalFromText(value);
    }
    setAnswers(nextAnswers);
    advance(currentStep, value, nextAnswers, bodyScan);
  }, [advance, answers, bodyScan, currentStep, input]);

  const submitOption = useCallback((value) => {
    if (!currentStep) return;
    const normalized = typeof value === 'object' ? value.value : value;
    const nextAnswers = { ...answers, [currentStep.key]: String(normalized) };
    setAnswers(nextAnswers);
    advance(currentStep, normalized, nextAnswers, bodyScan);
  }, [advance, answers, bodyScan, currentStep]);

  const captureScan = useCallback(async (slot) => {
    try {
      setBusy(true);
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (permission.status !== 'granted') {
        Alert.alert('Permission needed', 'Camera access lets you add optional body scan photos. You can skip this and keep going.');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: true,
        aspect: [3, 4],
        quality: 0.75,
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
      });
      if (result.canceled) return;
      setBodyScan((prev) => ({ ...prev, [slot]: result.assets?.[0]?.uri || null, completedAt: new Date().toISOString() }));
    } catch (e) {
      Alert.alert('Could not capture photo', e?.message || 'Try again.');
    } finally {
      setBusy(false);
    }
  }, []);

  const finishBodyScanStep = useCallback(() => {
    advance(currentStep, 'body-scan', answers, bodyScan);
  }, [advance, answers, bodyScan, currentStep]);

  const handleComplete = useCallback(async () => {
    const initialState = buildInitialState(answers, bodyScan, authName, authEmail);
    await saveOnboardingDraft({ stepIndex, messages, answers, bodyScan, input, completed: true, initialState });
    onComplete?.({ initialState, summary });
  }, [answers, authEmail, authName, bodyScan, input, messages, onComplete, stepIndex, summary]);

  const handleReset = useCallback(async () => {
    await clearOnboardingDraft().catch(() => {});
    const initialAnswers = {
      goalText: '', goal: '', timeframeWeeks: '12', targetWeight: '', sex: 'Male', age: '', height: '', weight: '', trainingDays: '4', equipment: 'Full gym', dietStyle: 'Balanced', barrier: '',
    };
    const introFlow = makeFlow(initialAnswers, authName);
    setAnswers(initialAnswers);
    setBodyScan({ front: null, side: null, back: null, completedAt: null });
    setInput('');
    setStepIndex(0);
    setMessages([{ role: 'coach', text: introFlow[0].prompt }]);
  }, [authName]);

  const s = useMemo(() => StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.bg },
    content: { padding: 16, gap: 12, paddingBottom: 32 },
    hero: { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border, borderRadius: 24, padding: 18, gap: 10 },
    heroTitle: { color: theme.text, fontSize: 24, fontWeight: '900' },
    heroSub: { color: theme.muted, fontSize: 14, lineHeight: 20 },
    topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    secondaryText: { color: theme.muted, fontSize: 13, fontWeight: '700' },
    ghostBtn: { borderWidth: 1, borderColor: theme.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 },
    chatCard: { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border, borderRadius: 24, padding: 14, minHeight: 360 },
    bubble: { maxWidth: '86%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 11, marginBottom: 10 },
    coachBubble: { alignSelf: 'flex-start', backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border },
    userBubble: { alignSelf: 'flex-end', backgroundColor: theme.accentSoft, borderWidth: 1, borderColor: theme.accent + '55' },
    coachText: { color: theme.text, fontSize: 14, lineHeight: 20 },
    userText: { color: theme.text, fontSize: 14, lineHeight: 20, fontWeight: '700' },
    composer: { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border, borderRadius: 24, padding: 14, gap: 12 },
    label: { color: theme.muted, fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.7 },
    input: { backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, borderRadius: 16, color: theme.text, paddingHorizontal: 14, paddingVertical: 13, fontSize: 15 },
    optionWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    optionChip: { borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.cardInner, paddingHorizontal: 14, paddingVertical: 10 },
    optionText: { color: theme.text, fontSize: 13, fontWeight: '700' },
    primaryBtn: { backgroundColor: theme.accent, borderRadius: 16, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
    primaryBtnText: { color: '#fff', fontSize: 15, fontWeight: '900' },
    assistRow: { flexDirection: 'row', gap: 10 },
    assistBtn: { flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 14, paddingVertical: 12, alignItems: 'center', backgroundColor: theme.cardInner },
    assistBtnText: { color: theme.text, fontSize: 13, fontWeight: '800' },
    scanGrid: { flexDirection: 'row', gap: 10 },
    scanCard: { flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 18, backgroundColor: theme.cardInner, overflow: 'hidden' },
    scanThumb: { width: '100%', height: 130, backgroundColor: theme.bg },
    scanPlaceholder: { height: 130, alignItems: 'center', justifyContent: 'center', padding: 12 },
    scanTitle: { color: theme.text, fontSize: 14, fontWeight: '800', textAlign: 'center' },
    scanHint: { color: theme.muted, fontSize: 12, textAlign: 'center', marginTop: 6 },
    scanBtn: { borderTopWidth: 1, borderTopColor: theme.border, paddingVertical: 11, alignItems: 'center' },
    scanBtnText: { color: theme.accent, fontSize: 13, fontWeight: '800' },
    summaryCard: { backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, borderRadius: 18, padding: 14, gap: 10 },
    summaryRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
    summaryLabel: { color: theme.muted, fontSize: 13, fontWeight: '700', flex: 1 },
    summaryValue: { color: theme.text, fontSize: 13, fontWeight: '900', flex: 1, textAlign: 'right' },
  }), [theme]);

  if (!hydrated) {
    return (
      <SafeAreaView style={s.screen}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 }}>
          <KiroxAvatar size={76} expression="idle" />
          <ActivityIndicator size="large" color={theme.accent} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scrollRef} contentContainerStyle={s.content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={s.hero}>
            <View style={s.topRow}>
              <KiroxAvatar size={44} expression="idle" />
              <TouchableOpacity style={s.ghostBtn} onPress={handleReset} activeOpacity={0.8}>
                <Text style={s.secondaryText}>Start over</Text>
              </TouchableOpacity>
            </View>
            <Text style={s.heroTitle}>Your Personal OS</Text>
            <Text style={s.heroSub}>Kirox turns goals into plans, plans into actions, and actions into results. Answer a few questions and your first plan builds itself.</Text>
          </View>

          <View style={s.chatCard}>
            {messages.map((message, index) => (
              <View key={`${message.role}_${index}`} style={[s.bubble, message.role === 'coach' ? s.coachBubble : s.userBubble]}>
                <Text style={message.role === 'coach' ? s.coachText : s.userText}>{message.text}</Text>
              </View>
            ))}
          </View>

          <View style={s.composer}>
            {currentStep?.type !== 'summary' && <Text style={s.label}>Current step</Text>}

            {(currentStep?.type === 'text' || currentStep?.type === 'number') && (
              <>
                <TextInput
                  style={s.input}
                  value={input}
                  onChangeText={setInput}
                  placeholder={currentStep.placeholder}
                  placeholderTextColor={theme.muted}
                  keyboardType={currentStep.type === 'number' ? 'numeric' : 'default'}
                  onSubmitEditing={submitText}
                />
                <TouchableOpacity style={s.primaryBtn} onPress={submitText} activeOpacity={0.85}>
                  <Text style={s.primaryBtnText}>Send</Text>
                </TouchableOpacity>
              </>
            )}

            {currentStep?.type === 'options' && (
              <View style={s.optionWrap}>
                {currentStep.options.map((option) => {
                  const value = typeof option === 'object' ? option.value : option;
                  const label = typeof option === 'object' ? option.label : option;
                  return (
                    <TouchableOpacity key={String(value)} style={s.optionChip} onPress={() => submitOption(option)} activeOpacity={0.82}>
                      <Text style={s.optionText}>{label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {currentStep?.type === 'bodyScan' && (
              <>
                <View style={s.scanGrid}>
                  {['front', 'side', 'back'].map((slot) => {
                    const uri = bodyScan?.[slot];
                    return (
                      <View key={slot} style={s.scanCard}>
                        {uri ? (
                          <Image source={{ uri }} style={s.scanThumb} contentFit="cover" />
                        ) : (
                          <View style={s.scanPlaceholder}>
                            <Text style={s.scanTitle}>{slot.charAt(0).toUpperCase() + slot.slice(1)}</Text>
                            <Text style={s.scanHint}>Optional progress photo</Text>
                          </View>
                        )}
                        <TouchableOpacity style={s.scanBtn} onPress={() => captureScan(slot)} activeOpacity={0.8}>
                          <Text style={s.scanBtnText}>{uri ? 'Retake photo' : 'Capture photo'}</Text>
                        </TouchableOpacity>
                      </View>
                    );
                  })}
                </View>
                <View style={s.assistRow}>
                  <TouchableOpacity style={s.assistBtn} onPress={onUseWizard} activeOpacity={0.8}>
                    <Text style={s.assistBtnText}>Use standard setup</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={busy ? [s.primaryBtn, { flex: 1, opacity: 0.7 }] : [s.primaryBtn, { flex: 1 }]} onPress={finishBodyScanStep} disabled={busy} activeOpacity={0.85}>
                    <Text style={s.primaryBtnText}>{busy ? 'Opening camera…' : 'Continue'}</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}

            {currentStep?.type === 'summary' && (
              <>
                <View style={s.summaryCard}>
                  <View style={s.summaryRow}>
                    <Text style={s.summaryLabel}>Primary goal</Text>
                    <Text style={s.summaryValue}>{summary.primaryGoal}</Text>
                  </View>
                  <View style={s.summaryRow}>
                    <Text style={s.summaryLabel}>Target timeline</Text>
                    <Text style={s.summaryValue}>{summary.timeframe}</Text>
                  </View>
                  <View style={s.summaryRow}>
                    <Text style={s.summaryLabel}>Training time</Text>
                    <Text style={s.summaryValue}>{summary.training}</Text>
                  </View>
                  <View style={s.summaryRow}>
                    <Text style={s.summaryLabel}>Equipment</Text>
                    <Text style={s.summaryValue}>{summary.equipment}</Text>
                  </View>
                  <View style={s.summaryRow}>
                    <Text style={s.summaryLabel}>Biggest challenge</Text>
                    <Text style={s.summaryValue}>{summary.challenge}</Text>
                  </View>
                  <View style={s.summaryRow}>
                    <Text style={s.summaryLabel}>Body scan</Text>
                    <Text style={s.summaryValue}>{summary.bodyScan}</Text>
                  </View>
                </View>
                <View style={s.assistRow}>
                  <TouchableOpacity style={s.assistBtn} onPress={onUseWizard} activeOpacity={0.8}>
                    <Text style={s.assistBtnText}>Use standard setup</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.primaryBtn, { flex: 1 }]} onPress={handleComplete} activeOpacity={0.85}>
                    <Text style={s.primaryBtnText}>Build my plan</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}