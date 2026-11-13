import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { convertTextToKiroxActions } from '../components/aiHelper';
import KIcon from '../components/ui/KIcon';
import { useTheme } from '../contexts/ThemeContext';
import { applyActions, buildExternalPrompt, describeAction, extractActions } from '../lib/aiImport';

// Talk it through in Claude or Grok, paste the answer here, and Kirox fills it in.
export default function ImportFromAIScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const [topic, setTopic] = useState('');
  const [copied, setCopied] = useState(false);
  const [pasted, setPasted] = useState('');
  const [reading, setReading] = useState(false);
  const [actions, setActions] = useState<any[]>([]);
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [applying, setApplying] = useState(false);
  const [results, setResults] = useState<any[] | null>(null);
  const [error, setError] = useState('');

  const s = useMemo(() => makeStyles(theme), [theme]);
  const chosen = actions.filter((_, i) => selected[i]);

  const copyPrompt = async () => {
    const prompt = await buildExternalPrompt(topic.trim());
    await Clipboard.setStringAsync(prompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const pasteFromClipboard = async () => {
    const text = await Clipboard.getStringAsync();
    if (text) setPasted(text);
  };

  const read = async () => {
    setError('');
    setResults(null);
    setReading(true);
    try {
      let found = extractActions(pasted);
      // No Kirox block in the reply → let the AI pull out what was agreed
      if (!found.length) found = await convertTextToKiroxActions(pasted);
      setActions(found);
      setSelected(Object.fromEntries(found.map((_, i) => [i, true])));
      if (!found.length) setError("Couldn't find anything to add. Ask Claude or Grok to finish with the Kirox block, then paste again.");
    } catch (e: any) {
      setError(e?.message || 'Something went wrong reading that.');
    } finally {
      setReading(false);
    }
  };

  const apply = async () => {
    setApplying(true);
    try {
      setResults(await applyActions(chosen));
    } finally {
      setApplying(false);
    }
  };

  const reset = () => {
    setPasted('');
    setActions([]);
    setSelected({});
    setResults(null);
    setError('');
  };

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.back()} style={s.backBtn} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Ionicons name="chevron-back" size={22} color={theme.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={s.eyebrow}>BRING IN FROM AI</Text>
          <Text style={s.title}>Claude or Grok → Kirox</Text>
        </View>
      </View>

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
          {/* Step 1 */}
          <View style={s.card}>
            <View style={s.stepRow}>
              <View style={s.stepNum}><Text style={s.stepNumText}>1</Text></View>
              <Text style={s.stepTitle}>Start the conversation</Text>
            </View>
            <Text style={s.body}>Copy a starter prompt with your goals, plan and targets, then paste it into Claude or Grok and talk it through.</Text>
            <TextInput
              value={topic}
              onChangeText={setTopic}
              placeholder="What do you want to work on? (optional)"
              placeholderTextColor={theme.subtle}
              style={s.input}
            />
            <TouchableOpacity onPress={copyPrompt} style={s.primaryBtn} activeOpacity={0.85}>
              <KIcon name={copied ? 'checkmark' : 'copy-outline'} size={17} color="#fff" />
              <Text style={s.primaryBtnText}>{copied ? 'Copied — now paste it in' : 'Copy starter prompt'}</Text>
            </TouchableOpacity>
            <View style={s.row}>
              <TouchableOpacity onPress={() => Linking.openURL('https://claude.ai/new')} style={s.secondaryBtn} activeOpacity={0.85}>
                <Text style={s.secondaryBtnText}>Open Claude</Text>
                <Ionicons name="open-outline" size={14} color={theme.text} />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => Linking.openURL('https://grok.com')} style={s.secondaryBtn} activeOpacity={0.85}>
                <Text style={s.secondaryBtnText}>Open Grok</Text>
                <Ionicons name="open-outline" size={14} color={theme.text} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Step 2 */}
          <View style={s.card}>
            <View style={s.stepRow}>
              <View style={s.stepNum}><Text style={s.stepNumText}>2</Text></View>
              <Text style={s.stepTitle}>Paste the answer</Text>
            </View>
            <Text style={s.body}>When you&apos;re happy, copy their last reply (or the whole chat) and paste it here.</Text>
            <TextInput
              value={pasted}
              onChangeText={setPasted}
              placeholder="Paste from Claude or Grok…"
              placeholderTextColor={theme.subtle}
              style={[s.input, s.inputTall]}
              multiline
              textAlignVertical="top"
            />
            <View style={s.row}>
              <TouchableOpacity onPress={pasteFromClipboard} style={s.secondaryBtn} activeOpacity={0.85}>
                <KIcon name="clipboard-outline" size={15} color={theme.text} />
                <Text style={s.secondaryBtnText}>Paste</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={read}
                disabled={!pasted.trim() || reading}
                style={[s.secondaryBtn, s.accentBtn, (!pasted.trim() || reading) && { opacity: 0.5 }]}
                activeOpacity={0.85}
              >
                {reading ? <ActivityIndicator size="small" color={theme.accent} /> : <KIcon name="sparkles-outline" size={15} color={theme.accent} />}
                <Text style={[s.secondaryBtnText, { color: theme.accent }]}>{reading ? 'Reading…' : 'Read it'}</Text>
              </TouchableOpacity>
            </View>
            {!!error && <Text style={s.error}>{error}</Text>}
          </View>

          {/* Step 3 */}
          {actions.length > 0 && (
            <View style={s.card}>
              <View style={s.stepRow}>
                <View style={s.stepNum}><Text style={s.stepNumText}>3</Text></View>
                <Text style={s.stepTitle}>Check and add</Text>
              </View>
              {actions.map((a, i) => {
                const d = describeAction(a);
                const result = results?.find((r) => r.action === a);
                const on = !!selected[i];
                return (
                  <TouchableOpacity
                    key={i}
                    style={[s.actionRow, !on && { opacity: 0.45 }]}
                    onPress={() => !results && setSelected((prev) => ({ ...prev, [i]: !prev[i] }))}
                    activeOpacity={0.8}
                  >
                    <KIcon name={d.icon} size={17} color={theme.accent} badge />
                    <View style={{ flex: 1 }}>
                      <Text style={s.actionTitle}>{d.title}</Text>
                      {!!d.detail && <Text style={s.actionDetail}>{d.detail}</Text>}
                      {result && <Text style={[s.actionDetail, { color: result.ok ? theme.green : theme.red }]}>{result.message}</Text>}
                    </View>
                    {!results && (
                      <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={on ? theme.accent : theme.subtle} />
                    )}
                  </TouchableOpacity>
                );
              })}
              {!results ? (
                <TouchableOpacity
                  onPress={apply}
                  disabled={!chosen.length || applying}
                  style={[s.primaryBtn, (!chosen.length || applying) && { opacity: 0.5 }]}
                  activeOpacity={0.85}
                >
                  {applying ? <ActivityIndicator color="#fff" /> : <KIcon name="checkmark" size={17} color="#fff" />}
                  <Text style={s.primaryBtnText}>{applying ? 'Adding…' : `Add ${chosen.length} to Kirox`}</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity onPress={reset} style={s.primaryBtn} activeOpacity={0.85}>
                  <Text style={s.primaryBtnText}>Done — bring in something else</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function makeStyles(theme: any) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: theme.bg },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 12 },
    backBtn: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border },
    eyebrow: { color: theme.accent, fontSize: 10, fontWeight: '900', letterSpacing: 1 },
    title: { color: theme.text, fontSize: 22, fontWeight: '900', letterSpacing: -0.4, marginTop: 2 },
    content: { padding: 16, paddingBottom: 48, gap: 14 },
    card: { backgroundColor: theme.card, borderRadius: 22, borderWidth: 1, borderColor: theme.border, padding: 16, gap: 12 },
    stepRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    stepNum: { width: 26, height: 26, borderRadius: 13, backgroundColor: theme.accent + '22', borderWidth: 1, borderColor: theme.accent + '55', alignItems: 'center', justifyContent: 'center' },
    stepNumText: { color: theme.accent, fontSize: 13, fontWeight: '900' },
    stepTitle: { color: theme.text, fontSize: 16, fontWeight: '800' },
    body: { color: theme.muted, fontSize: 13, lineHeight: 19 },
    input: { backgroundColor: theme.cardInner, borderRadius: 14, borderWidth: 1, borderColor: theme.border, color: theme.text, fontSize: 14, paddingHorizontal: 14, paddingVertical: 12 },
    inputTall: { minHeight: 140, maxHeight: 260 },
    row: { flexDirection: 'row', gap: 10 },
    primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: theme.accent, borderRadius: 14, paddingVertical: 14 },
    primaryBtnText: { color: '#fff', fontSize: 14, fontWeight: '900' },
    secondaryBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: theme.cardInner, borderRadius: 14, borderWidth: 1, borderColor: theme.border, paddingVertical: 12 },
    secondaryBtnText: { color: theme.text, fontSize: 13, fontWeight: '800' },
    accentBtn: { backgroundColor: theme.accent + '18', borderColor: theme.accent + '55' },
    error: { color: theme.red, fontSize: 13, lineHeight: 18 },
    actionRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: theme.border },
    actionTitle: { color: theme.text, fontSize: 14, fontWeight: '800' },
    actionDetail: { color: theme.muted, fontSize: 12, marginTop: 3, lineHeight: 17 },
  });
}
