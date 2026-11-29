// components/AskKirox.js

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    ActivityIndicator,
    KeyboardAvoidingView,
    Modal,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { useTheme } from '../contexts/ThemeContext';
import { executeAIAction, parseAIResponse } from "../lib/aiActions";
import { buildAIContext } from "../lib/buildAIContext";
import { queueCoachBrainRefresh } from "../lib/coachBrainRefreshQueue";
import { rememberCoachConversationTurn } from "../lib/coachConversationStore";
import { askCoach } from "./aiHelper";
import KiroxAvatar from './KiroxAvatar';
// Graceful fallback — expo-speech-recognition requires a native dev build; not available in Expo Go
let ExpoSpeechRecognitionModule = {
  stop: () => {},
  start: () => {},
  requestPermissionsAsync: async () => ({ granted: false }),
};
let useSpeechRecognitionEvent = (_event, _handler) => { useEffect(() => {}, []); };
try {
  const _sr = require('expo-speech-recognition');
  if (_sr.ExpoSpeechRecognitionModule) ExpoSpeechRecognitionModule = _sr.ExpoSpeechRecognitionModule;
  if (typeof _sr.useSpeechRecognitionEvent === 'function') useSpeechRecognitionEvent = _sr.useSpeechRecognitionEvent;
} catch (_) {}


const THINKING_LABELS = {
  workout: "Checking your plan...",
  active_workout: "Reading your session...",
  nutrition: "Checking your macros...",
  shopping: "Finding NZ options...",
  planner: "Reviewing your schedule...",
  cardio: "Analysing your training...",
  clock: "Thinking...",
  settings: "Looking that up...",
  dashboard: "Reading your data...",
  trainer: "Reading your training, nutrition, and recovery...",
  general: "Thinking...",
};

const PLACEHOLDERS = {
  workout: "Ask about sets, reps, form, or exercise swaps...",
  active_workout: "Ask about rest times, form, pacing, or what to do next...",
  cardio: "Ask about pace, zones, intervals, distance, or session ideas...",
  nutrition: "Ask about calories, meal timing, macros, or food choices...",
  planner: "Ask about routines, priorities, or scheduling...",
  shopping: "Ask for shopping ideas, swaps, or simple meals...",
  clock: "Ask about timers, routines, or managing your time...",
  settings: "Ask how features work or what settings to use...",
  dashboard: "Ask me anything about your fitness journey...",
  trainer: "Ask about your plan, meals, recovery, progress, or what to do next...",
  general: "Ask Kirox anything...",
};

function getStarterPrompts(context) {
  switch (context) {
    case "workout":
      return [
        "Build me a 45 minute upper body session",
        "What should I do instead of barbell bench?",
        "How should I progress my incline dumbbell press?",
      ];
    case "active_workout":
      return [
        "How long should I rest between sets?",
        "My shoulder feels off on pressing, what should I change?",
        "What should I do after this exercise?",
      ];
    case "cardio":
      return [
        "Give me a 20 minute interval session",
        "What pace should I hold for fat loss?",
        "How do I improve my 5km time?",
      ];
    case "nutrition":
      return [
        "How much protein do I have left today?",
        "Give me 3 high protein snack ideas",
        "What should I eat after training?",
      ];
    case "trainer":
      return [
        "What should I do today based on my plan and recovery?",
        "Review my training and nutrition and give me the next best move",
        "Adjust my next workout like a real PT would",
      ];
    case "planner":
      return [
        "Help me plan my week",
        "How do I fit training into a busy day?",
        "Give me a simple evening routine",
      ];
    case "shopping":
      return [
        "Build a simple muscle-gain shopping list",
        "What are cheap high-protein foods?",
        "What can I swap for chicken this week?",
      ];
    case "clock":
      return [
        "Set me a 90 second rest timer routine",
        "What's a good morning routine structure?",
        "How should I time my warm-up?",
      ];
    case "settings":
      return [
        "What does the household feature do?",
        "Should I set up a PIN?",
        "How do I rebuild my workout plan?",
      ];
    default:
      return [
        "Help me stay on track this week",
        "What should I focus on today?",
        "Give me one practical next step",
      ];
  }
}

export default function AskKirox({
  context = "general",
  appSummary = "",
  triggerLabel = "Kirox AI",
  floating = false,
  inline = false,
  actionHandlers = null,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextSummary, setContextSummary] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [errorRetryText, setErrorRetryText] = useState(null);
  const [pendingActions, setPendingActions] = useState([]);

  const { theme } = useTheme();

  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState("");

  const scrollRef = useRef(null);
  const handleSendRef = useRef(null);
  const contextBuiltAtRef = useRef(0);
  const starterPrompts = useMemo(() => getStarterPrompts(context), [context]);
  const thinkingLabel = THINKING_LABELS[context] || "Thinking...";

  // Auto-load context when used inline (no trigger button to open)
  useEffect(() => {
    if (!inline) return;
    setContextLoading(true);
    buildAIContext(context)
      .then((ctx) => { setContextSummary(ctx); contextBuiltAtRef.current = Date.now(); })
      .catch(() => setContextSummary(appSummary || ""))
      .finally(() => setContextLoading(false));
  }, [inline, context, appSummary]);

  const scrollToBottom = useCallback(() => {
    setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 100);
  }, []);

  const handleOpen = useCallback(async () => {
    setIsOpen(true);
    setContextLoading(true);
    try {
      const ctx = await buildAIContext(context);
      setContextSummary(ctx);
      contextBuiltAtRef.current = Date.now();
    } catch (e) {
      console.log("AskKirox buildAIContext failed:", e?.message || e);
      setContextSummary(appSummary || "");
    } finally {
      setContextLoading(false);
    }
  }, [context, appSummary]);

  const handleClose = useCallback(() => {
    setIsOpen(false);
    if (isListening) ExpoSpeechRecognitionModule.stop();
  }, [isListening]);

  // ── STT hooks — only act when this component owns the session (isListening=true) ──
  useSpeechRecognitionEvent("start", () => { if (isListening) return; }); // no-op; state set in startListening
  useSpeechRecognitionEvent("end", () => {
    setIsListening(false);
    setTranscript("");
  });
  useSpeechRecognitionEvent("result", (event) => {
    if (!isListening) return;
    const text = event.results?.[0]?.transcript || "";
    setTranscript(text);
    setInput(text); // live preview in input field
    if (event.isFinal && text.trim()) {
      setInput("");
      setTranscript("");
      handleSendRef.current?.(text.trim());
    }
  });
  useSpeechRecognitionEvent("error", () => {
    setIsListening(false);
    setTranscript("");
  });

  function actionLabel(action) {
    switch (String(action.type).toLowerCase()) {
      case 'log_food':            return `Log ${action.name || 'food'} (${action.calories || 0} kcal)`;
      case 'add_todo':            return `Add task: "${action.title || 'Task'}"`;
      case 'log_water':           return `Log ${action.ml || 250}ml water`;
      case 'substitute_exercise': return `Swap ${action.exerciseName || 'exercise'}`;
      case 'set_run_goal':        return `Set run goal: ${action.race || 'run'}${action.raceDate ? ` on ${action.raceDate}` : ''}`;
      case 'add_injury':          return `Note injury: ${action.label || ''}`;
      case 'remove_injury':       return `Clear injury: ${action.label || ''}`;
      default:                    return `Apply: ${action.type}`;
    }
  }

  const handleClear = useCallback(() => {
    setMessages([]);
    setInput("");
    setPendingActions([]);
  }, []);

  const appendMessage = useCallback((msg) => {
    setMessages((prev) => [...prev, msg]);
  }, []);

  const handleSend = useCallback(async (forcedText, baseMessages) => {
    const text = String(forcedText ?? input).trim();
    if (!text || loading) return;

    setErrorRetryText(null);
    setShowSuggestions(false);

    const currentMessages = baseMessages ?? messages;
    const userMsg = { role: "user", text };
    const nextMessages = [...currentMessages, userMsg];

    setMessages(nextMessages);
    rememberCoachConversationTurn({
      role: "user",
      context,
      text,
    }).then(() => {
      queueCoachBrainRefresh(900, "coach_user_message");
    }).catch(() => {});
    setInput("");
    setLoading(true);
    scrollToBottom();

    try {
      let liveContext = contextSummary;

      // Only rebuild context if more than 60 seconds have passed since last build
      if (Date.now() - contextBuiltAtRef.current > 60000) {
        try {
          const refreshed = await buildAIContext(context);
          if (refreshed?.trim()) {
            liveContext = refreshed;
            if (refreshed !== contextSummary) setContextSummary(refreshed);
            contextBuiltAtRef.current = Date.now();
          }
        } catch {}
      }

      const rawAnswer = await askCoach(nextMessages, context, liveContext || appSummary);

      const { displayText, actions } = parseAIResponse(rawAnswer);

      appendMessage({ role: "model", text: displayText });
      rememberCoachConversationTurn({
        role: "model",
        context,
        text: displayText,
      }).then(() => {
        queueCoachBrainRefresh(900, "coach_model_response");
      }).catch(() => {});

      if (actions.length > 0) {
        setPendingActions(actions);
      }
    } catch (e) {
      appendMessage({
        role: "model",
        text: `Something went wrong — ${e?.message || "please try again."}`,
        isError: true,
      });
      setErrorRetryText(text);
      console.log("ASK KIROX ERROR:", e);
    } finally {
      setLoading(false);
      scrollToBottom();
    }
  }, [input, loading, messages, context, contextSummary, appSummary, scrollToBottom, appendMessage, actionHandlers]);

  const handleRetry = useCallback(() => {
    const text = errorRetryText;
    if (!text) return;
    setErrorRetryText(null);
    // Drop the last error message + the original user message before retrying
    const trimmed = messages.slice(0, -2);
    handleSend(text, trimmed);
  }, [errorRetryText, messages, handleSend]);

  const applyAction = useCallback(async (action, index) => {
    setPendingActions(prev => prev.filter((_, i) => i !== index));
    try {
      const result = await executeAIAction(action, actionHandlers || {});
      if (result) appendMessage({ role: "model", text: result, isAction: true });
    } catch (e) {
      console.log("AskKirox action failed:", action?.type, e?.message || e);
    }
  }, [actionHandlers, appendMessage]);

  const skipAction = useCallback((index) => {
    setPendingActions(prev => prev.filter((_, i) => i !== index));
  }, []);

  // Keep ref current so STT result handler always calls the latest send fn
  handleSendRef.current = handleSend;

  const startListening = useCallback(async () => {
    try {
      const { granted } = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!granted) return;
      setTranscript("");
      setInput("");
      setIsListening(true);
      ExpoSpeechRecognitionModule.start({ lang: "en-US", interimResults: true, continuous: false });
    } catch {}
  }, []);

  const stopListening = useCallback(() => {
    ExpoSpeechRecognitionModule.stop();
  }, []);

  const styles = useMemo(() => {
    const userBubble = theme.accent + '30';
    const actionBubble = theme.green + '18';
    const actionStroke = theme.green + '50';
    const errorRedBg = theme.red + '18';
    const errorRedBorder = theme.red + '60';
    return StyleSheet.create({
      triggerBtn: {
        backgroundColor: theme.cardInner,
        paddingVertical: 10,
        paddingHorizontal: 14,
        borderRadius: 20,
        borderWidth: 1,
        borderColor: theme.border,
      },
      floatingTriggerBtn: {
        minWidth: 96,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.cardInner,
        borderColor: theme.borderStrong,
        shadowColor: '#000',
        shadowOpacity: 0.25,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 5 },
        elevation: 6,
      },
      triggerText: { color: theme.text, fontWeight: '800', fontSize: 13 },
      overlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.75)',
        justifyContent: 'flex-end',
      },
      sheet: {
        backgroundColor: theme.card,
        height: '80%',
        borderTopLeftRadius: 28,
        borderTopRightRadius: 28,
        overflow: 'hidden',
      },
      header: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        padding: 20,
        paddingBottom: 14,
        borderBottomWidth: 1,
        borderBottomColor: theme.border,
      },
      headerTitle: { color: theme.text, fontSize: 19, fontWeight: '900' },
      headerSub: { color: theme.muted, fontSize: 12, marginTop: 2 },
      headerActions: { flexDirection: 'row', alignItems: 'center' },
      clearBtn: { paddingHorizontal: 10, paddingVertical: 4, marginRight: 4 },
      clearText: { color: theme.muted, fontWeight: '700', fontSize: 12 },
      closeBtn: { paddingHorizontal: 6, paddingVertical: 4 },
      closeText: { color: theme.muted, fontWeight: '900', fontSize: 18 },
      chatArea: { flex: 1 },
      chatContent: { padding: 16, paddingBottom: 8 },
      emptyState: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 36,
      },
      emptyIcon: { fontSize: 40, marginBottom: 12 },
      emptyTitle: { color: theme.text, fontWeight: '800', fontSize: 16, marginBottom: 8 },
      emptyHint: {
        color: theme.muted,
        fontSize: 13,
        textAlign: 'center',
        maxWidth: 270,
        marginBottom: 18,
      },
      loadingContextText: { color: theme.muted, fontSize: 13, marginTop: 12 },
      suggestionWrap: { width: '100%' },
      suggestionChip: {
        backgroundColor: theme.cardInner,
        borderWidth: 1,
        borderColor: theme.border,
        paddingVertical: 12,
        paddingHorizontal: 14,
        borderRadius: 14,
        marginBottom: 10,
      },
      suggestionText: {
        color: theme.text,
        fontSize: 13,
        lineHeight: 18,
        fontWeight: '700',
      },
      bubble: {
        maxWidth: '86%',
        paddingHorizontal: 14,
        paddingVertical: 11,
        borderRadius: 16,
        marginBottom: 10,
      },
      userBubble: {
        alignSelf: 'flex-end',
        backgroundColor: userBubble,
        borderBottomRightRadius: 4,
      },
      modelBubble: {
        alignSelf: 'flex-start',
        backgroundColor: theme.cardInner,
        borderWidth: 1,
        borderColor: theme.border,
        borderBottomLeftRadius: 4,
      },
      actionBubble: {
        alignSelf: 'stretch',
        backgroundColor: actionBubble,
        borderWidth: 1,
        borderColor: actionStroke,
        borderRadius: 10,
        maxWidth: '100%',
      },
      errorBubble: {
        alignSelf: 'flex-start',
        backgroundColor: errorRedBg,
        borderWidth: 1,
        borderColor: errorRedBorder,
        borderRadius: 16,
        borderBottomLeftRadius: 4,
      },
      bubbleText: { fontSize: 14, lineHeight: 21 },
      userText: { color: theme.text },
      modelText: { color: theme.muted },
      actionText: { color: theme.green, fontSize: 13 },
      errorText: { color: theme.red, fontSize: 13 },
      typingBubble: { flexDirection: 'row', alignItems: 'center' },
      retryBtn: {
        marginTop: 8,
        alignSelf: 'flex-start',
        backgroundColor: errorRedBg,
        borderWidth: 1,
        borderColor: errorRedBorder,
        paddingVertical: 5,
        paddingHorizontal: 12,
        borderRadius: 8,
      },
      retryText: { color: theme.red, fontSize: 12, fontWeight: '700' },
      inlineSuggestions: {
        marginTop: 8,
        marginBottom: 4,
      },
      inputRow: {
        flexDirection: 'row',
        alignItems: 'flex-end',
        padding: 12,
        paddingBottom: 12,
        borderTopWidth: 1,
        borderTopColor: theme.border,
        gap: 8,
      },
      micBtn: {
        width: 44,
        height: 44,
        borderRadius: 22,
        borderWidth: 1.5,
        borderColor: theme.border,
        backgroundColor: theme.cardInner,
        alignItems: 'center',
        justifyContent: 'center',
      },
      micBtnActive: {
        borderColor: theme.orange,
        backgroundColor: theme.orange + '30',
      },
      micIcon: { fontSize: 18 },
      input: {
        flex: 1,
        backgroundColor: theme.bg,
        color: theme.text,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: theme.border,
        maxHeight: 110,
        fontSize: 14,
        marginRight: 10,
      },
      sendBtn: {
        width: 48,
        height: 48,
        backgroundColor: theme.accent,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
      },
      sendBtnDisabled: { opacity: 0.45 },
      sendIcon: { color: '#FFF', fontWeight: '900', fontSize: 18 },
      pendingBar: {
        borderTopWidth: 1,
        borderTopColor: theme.border,
        paddingHorizontal: 12,
        paddingVertical: 8,
        gap: 6,
        backgroundColor: theme.cardInner,
      },
      pendingChip: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: theme.green + '18',
        borderWidth: 1,
        borderColor: theme.green + '50',
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 8,
      },
      pendingLabel: {
        flex: 1,
        color: theme.green,
        fontSize: 13,
        fontWeight: '700',
        marginRight: 8,
      },
      pendingBtns: { flexDirection: 'row', gap: 6 },
      applyBtn: {
        backgroundColor: theme.green,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 7,
      },
      applyText: { color: '#000', fontWeight: '800', fontSize: 12 },
      skipBtn: {
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: theme.border,
      },
      skipText: { color: theme.muted, fontWeight: '700', fontSize: 12 },
    });
  }, [theme]);

  const showEmpty = messages.length === 0;

  // Inline mode — render chat UI directly, no button or modal wrapper
  if (inline) {
    return (
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View style={[styles.sheet, { borderTopLeftRadius: 0, borderTopRightRadius: 0, height: "100%" }]}>
          <View style={styles.header}>
            <KiroxAvatar size={40} speaking={loading} listening={isListening} />
            <View style={{ flex: 1, paddingRight: 12, paddingLeft: 10 }}>
              <Text style={styles.headerTitle}>Kirox AI</Text>
              <Text style={styles.headerSub}>{PLACEHOLDERS[context] || PLACEHOLDERS.general}</Text>
            </View>
            <View style={styles.headerActions}>
              {messages.length > 0 && !showSuggestions && (
                <TouchableOpacity onPress={() => setShowSuggestions(true)} style={styles.clearBtn}>
                  <Text style={styles.clearText}>Suggest</Text>
                </TouchableOpacity>
              )}
              {messages.length > 0 && (
                <TouchableOpacity onPress={handleClear} style={styles.clearBtn}>
                  <Text style={styles.clearText}>Clear</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          <ScrollView ref={scrollRef} style={styles.chatArea} contentContainerStyle={styles.chatContent} keyboardShouldPersistTaps="handled">
            {showEmpty ? (
              <View style={styles.emptyState}>
                {contextLoading ? (
                  <>
                    <ActivityIndicator color={theme.accent} />
                    <Text style={styles.loadingContextText}>Loading your data...</Text>
                  </>
                ) : (
                  <>
                    <Text style={styles.emptyIcon}>🤖</Text>
                    <Text style={styles.emptyTitle}>Kirox AI is ready</Text>
                    <Text style={styles.emptyHint}>{PLACEHOLDERS[context] || PLACEHOLDERS.general}</Text>
                    <View style={styles.suggestionWrap}>
                      {starterPrompts.map((item) => (
                        <TouchableOpacity key={item} style={styles.suggestionChip} onPress={() => handleSend(item)}>
                          <Text style={styles.suggestionText}>{item}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </>
                )}
              </View>
            ) : (
              <>
                {messages.map((msg, i) => (
                  <View key={`${msg.role}-${i}`} style={[styles.bubble, msg.role === "user" && styles.userBubble, msg.role === "model" && !msg.isAction && !msg.isError && styles.modelBubble, msg.isAction && styles.actionBubble, msg.isError && styles.errorBubble]}>
                    <Text style={[styles.bubbleText, msg.role === "user" && styles.userText, msg.role === "model" && !msg.isAction && !msg.isError && styles.modelText, msg.isAction && styles.actionText, msg.isError && styles.errorText]}>{msg.text}</Text>
                    {msg.isError && errorRetryText && (
                      <TouchableOpacity onPress={handleRetry} style={styles.retryBtn}>
                        <Text style={styles.retryText}>Retry</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ))}
                {showSuggestions && (
                  <View style={styles.inlineSuggestions}>
                    {starterPrompts.map((item) => (
                      <TouchableOpacity key={item} style={styles.suggestionChip} onPress={() => handleSend(item)}>
                        <Text style={styles.suggestionText}>{item}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </>
            )}
            {loading && (
              <View style={[styles.bubble, styles.modelBubble, styles.typingBubble]}>
                <ActivityIndicator size="small" color={theme.accent} />
                <Text style={[styles.bubbleText, styles.modelText, { marginLeft: 8 }]}>{thinkingLabel}</Text>
              </View>
            )}
          </ScrollView>

          {pendingActions.length > 0 && (
            <View style={styles.pendingBar}>
              {pendingActions.map((action, i) => (
                <View key={i} style={styles.pendingChip}>
                  <Text style={styles.pendingLabel}>{actionLabel(action)}</Text>
                  <View style={styles.pendingBtns}>
                    <TouchableOpacity onPress={() => applyAction(action, i)} style={styles.applyBtn}>
                      <Text style={styles.applyText}>Apply</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => skipAction(i)} style={styles.skipBtn}>
                      <Text style={styles.skipText}>Skip</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </View>
          )}

          <View style={styles.inputRow}>
            <TouchableOpacity
              style={[styles.micBtn, isListening && styles.micBtnActive]}
              onPress={isListening ? stopListening : startListening}
            >
              <Text style={styles.micIcon}>{isListening ? "⏹" : "🎤"}</Text>
            </TouchableOpacity>
            <TextInput
              style={styles.input}
              placeholder={isListening ? (transcript || "Listening…") : "Message Kirox..."}
              placeholderTextColor={isListening ? theme.accent : theme.muted}
              value={input}
              onChangeText={setInput}
              multiline
              maxLength={600}
              returnKeyType="send"
              blurOnSubmit={false}
              onFocus={scrollToBottom}
              onSubmitEditing={() => { if (input.trim() && !loading) handleSend(); }}
            />
            <TouchableOpacity
              style={[styles.sendBtn, (!input.trim() || loading) && styles.sendBtnDisabled]}
              onPress={() => handleSend()}
              disabled={!input.trim() || loading}
            >
              {loading ? <ActivityIndicator color="#FFF" size="small" /> : <Text style={styles.sendIcon}>➤</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    );
  }

  return (
    <>
      <TouchableOpacity
        style={[styles.triggerBtn, floating && styles.floatingTriggerBtn]}
        onPress={handleOpen}
        activeOpacity={0.85}
      >
        <Text style={styles.triggerText}>{triggerLabel}</Text>
      </TouchableOpacity>

      <Modal
        visible={isOpen}
        transparent
        animationType="slide"
        onRequestClose={handleClose}
      >
        <View style={styles.overlay}>
          <KeyboardAvoidingView
            behavior="padding"
            keyboardVerticalOffset={Platform.OS === "android" ? 25 : 0}
            style={styles.sheet}
          >

            {/* Header */}
            <View style={styles.header}>
              <KiroxAvatar size={40} speaking={loading} listening={isListening} />
              <View style={{ flex: 1, paddingRight: 12, paddingLeft: 10 }}>
                <Text style={styles.headerTitle}>Kirox AI</Text>
                <Text style={styles.headerSub}>
                  {PLACEHOLDERS[context] || PLACEHOLDERS.general}
                </Text>
              </View>
              <View style={styles.headerActions}>
                {messages.length > 0 && !showSuggestions && (
                  <TouchableOpacity onPress={() => setShowSuggestions(true)} style={styles.clearBtn}>
                    <Text style={styles.clearText}>Suggest</Text>
                  </TouchableOpacity>
                )}
                {messages.length > 0 && (
                  <TouchableOpacity onPress={handleClear} style={styles.clearBtn}>
                    <Text style={styles.clearText}>Clear</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity onPress={handleClose} style={styles.closeBtn}>
                  <Text style={styles.closeText}>✕</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Chat area */}
            <ScrollView
              ref={scrollRef}
              style={styles.chatArea}
              contentContainerStyle={styles.chatContent}
              keyboardShouldPersistTaps="handled"
            >
              {showEmpty ? (
                <View style={styles.emptyState}>
                  {contextLoading ? (
                    <>
                      <KiroxAvatar size={100} speaking={false} listening={true} />
                      <Text style={[styles.loadingContextText, { marginTop: 12 }]}>
                        Loading your data...
                      </Text>
                    </>
                  ) : (
                    <>
                      <KiroxAvatar size={100} speaking={loading} listening={isListening} />
                      <Text style={[styles.emptyTitle, { marginTop: 16 }]}>Kirox is ready</Text>
                      <Text style={styles.emptyHint}>
                        {PLACEHOLDERS[context] || PLACEHOLDERS.general}
                      </Text>
                      <View style={styles.suggestionWrap}>
                        {starterPrompts.map((item) => (
                          <TouchableOpacity
                            key={item}
                            style={styles.suggestionChip}
                            onPress={() => handleSend(item)}
                          >
                            <Text style={styles.suggestionText}>{item}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </>
                  )}
                </View>
              ) : (
                <>
                  {messages.map((msg, i) => (
                    <View
                      key={`${msg.role}-${i}`}
                      style={[
                        styles.bubble,
                        msg.role === "user" && styles.userBubble,
                        msg.role === "model" && !msg.isAction && !msg.isError && styles.modelBubble,
                        msg.isAction && styles.actionBubble,
                        msg.isError && styles.errorBubble,
                      ]}
                    >
                      <Text
                        style={[
                          styles.bubbleText,
                          msg.role === "user" && styles.userText,
                          msg.role === "model" && !msg.isAction && !msg.isError && styles.modelText,
                          msg.isAction && styles.actionText,
                          msg.isError && styles.errorText,
                        ]}
                      >
                        {msg.text}
                      </Text>
                      {msg.isError && errorRetryText && (
                        <TouchableOpacity onPress={handleRetry} style={styles.retryBtn}>
                          <Text style={styles.retryText}>Retry</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  ))}
                  {showSuggestions && (
                    <View style={styles.inlineSuggestions}>
                      {starterPrompts.map((item) => (
                        <TouchableOpacity
                          key={item}
                          style={styles.suggestionChip}
                          onPress={() => handleSend(item)}
                        >
                          <Text style={styles.suggestionText}>{item}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}
                </>
              )}

              {loading && (
                <View style={[styles.bubble, styles.modelBubble, styles.typingBubble]}>
                  <ActivityIndicator size="small" color={theme.accent} />
                  <Text style={[styles.bubbleText, styles.modelText, { marginLeft: 8 }]}>
                    {thinkingLabel}
                  </Text>
                </View>
              )}
            </ScrollView>

            {pendingActions.length > 0 && (
              <View style={styles.pendingBar}>
                {pendingActions.map((action, i) => (
                  <View key={i} style={styles.pendingChip}>
                    <Text style={styles.pendingLabel}>{actionLabel(action)}</Text>
                    <View style={styles.pendingBtns}>
                      <TouchableOpacity onPress={() => applyAction(action, i)} style={styles.applyBtn}>
                        <Text style={styles.applyText}>Apply</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => skipAction(i)} style={styles.skipBtn}>
                        <Text style={styles.skipText}>Skip</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            )}

            {/* Input row */}
            <View style={styles.inputRow}>
              <TouchableOpacity
                style={[styles.micBtn, isListening && styles.micBtnActive]}
                onPress={isListening ? stopListening : startListening}
              >
                <Text style={styles.micIcon}>{isListening ? "⏹" : "🎤"}</Text>
              </TouchableOpacity>
              <TextInput
                style={styles.input}
                placeholder={isListening ? (transcript || "Listening…") : "Message Kirox..."}
                placeholderTextColor={isListening ? theme.accent : theme.muted}
                value={input}
                onChangeText={setInput}
                multiline
                maxLength={600}
                returnKeyType="send"
                blurOnSubmit={false}
                onSubmitEditing={() => { if (input.trim() && !loading) handleSend(); }}
              />
              <TouchableOpacity
                style={[
                  styles.sendBtn,
                  (!input.trim() || loading) && styles.sendBtnDisabled,
                ]}
                onPress={() => handleSend()}
                disabled={!input.trim() || loading}
              >
                {loading ? (
                  <ActivityIndicator color="#FFF" size="small" />
                ) : (
                  <Text style={styles.sendIcon}>➤</Text>
                )}
              </TouchableOpacity>
            </View>

          </KeyboardAvoidingView>
        </View>
      </Modal>
    </>
  );
}

