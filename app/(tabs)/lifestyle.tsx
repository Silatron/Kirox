import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LinearGradient } from 'expo-linear-gradient';
import * as Notifications from 'expo-notifications';
import { useFocusEffect, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Dimensions,
    Modal,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';

import { SafeAreaView } from 'react-native-safe-area-context';
import { getNotesSuggestions } from '../../components/aiHelper';
import { loadShoppingItems } from '../../components/shoppingStore';
import {
    addTodo,
    countOpenTodoSeries,
    countOpenTodosForDate,
    getTodosForDate,
    isTodoDoneOnDate,
    loadTodos,
    toggleTodoDone,
} from '../../components/todoStore';
import { useTheme } from '../../contexts/ThemeContext';
import {
    computeStreak,
    isDoneToday,
    loadHabits,
    setHabitReminder,
    streakBadge,
    toggleHabitToday,
} from '../../lib/habitStore';
import {
    addLifestyleTodo,
    deleteLifestyleTodo,
    loadLifestyleTodos,
    toggleLifestyleTodo,
} from '../../lib/lifestyleTodoStore';
import { loadNotes, saveNotes } from '../../lib/notesStore';
import { loadProfile } from '../../lib/profileStore';
import BackButton from '../../components/BackButton';

const W = Dimensions.get('window').width;

let _lsCache: {
  habits: any[];
  todos: any[];
  shopItems: any[];
  alarmCt: number;
} | null = null;
let _lsCacheTs = 0;
const LS_CACHE_TTL = 60_000;

const ALARM_KEYS = [
  'planner_alarms_v2', 'kirox_alarms_v1', 'kirox_clock_alarms_v1',
  'KIROX_CLOCK_ALARMS_V1', 'clock_alarms', 'KIROX_CLOCK_STATE_V1',
];

function extractAlarms(raw: any): any[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.alarms)) return raw.alarms;
  if (Array.isArray(raw?.items)) return raw.items;
  return [];
}

function todayDateKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const sh = StyleSheet.create({
  row:       { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  title:     { fontSize: 13, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.7 },
  badge:     { borderRadius: 999, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 2 },
  badgeText: { fontSize: 11, fontWeight: '900' },
  more:      { fontSize: 12, fontWeight: '700' },
});

function SectionHeader({ title, badge, badgeColor, onMore, moreLabel, theme }: any) {
  const ac = badgeColor ?? theme.accent;
  return (
    <View style={[sh.row, { paddingLeft: 12, borderLeftWidth: 3, borderLeftColor: ac }]}>
      <Text style={[sh.title, { color: theme.text }]}>{title}</Text>
      {badge != null && (
        <View style={[sh.badge, { backgroundColor: (badgeColor ?? theme.accent) + '22', borderColor: (badgeColor ?? theme.accent) + '44' }]}>
          <Text style={[sh.badgeText, { color: badgeColor ?? theme.accent }]}>{badge}</Text>
        </View>
      )}
      <View style={{ flex: 1 }} />
      {onMore && (
        <TouchableOpacity onPress={onMore} activeOpacity={0.7}>
          <Text style={[sh.more, { color: theme.muted }]}>{moreLabel ?? 'See all'} ›</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

export default function LifestyleTab() {
  const router = useRouter();
  const { theme } = useTheme();

  const [habits, setHabits]             = useState<any[]>([]);
  const [todoCt, setTodoCt]             = useState(0);
  const [shopCt, setShopCt]             = useState(0);
  const [taskCt, setTaskCt]             = useState(0);
  const [alarmCt, setAlarmCt]           = useState(0);
  const [isLoading, setIsLoading]       = useState(true);
  const [todayTasks, setTodayTasks]     = useState<any[]>([]);
  const [addTitle, setAddTitle]         = useState('');
  const [addSaving, setAddSaving]       = useState(false);

  const [lsTodos,       setLsTodos]       = useState<any[]>([]);
  const [lsInput,       setLsInput]       = useState('');
  const [lsSaving,      setLsSaving]      = useState(false);
  const [habitsExpanded, setHabitsExpanded] = useState(false);
  const [reminderModal, setReminderModal]   = useState<{visible:boolean; habit:any|null}>({visible:false, habit:null});
  const [profileName,   setProfileName]    = useState('');

  const [notesText,        setNotesText]        = useState('');
  const [notesAiLoading,   setNotesAiLoading]   = useState(false);
  const [notesSuggestions, setNotesSuggestions] = useState<any[]>([]);
  const [suggestModal,     setSuggestModal]     = useState(false);
  const [timePickerModal,  setTimePickerModal]  = useState<{
    visible: boolean; suggestion: any | null; mode: 'reminder' | 'alarm' | null;
  }>({ visible: false, suggestion: null, mode: null });
  const notesTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const todayKey = todayDateKey();

  const applyData = useCallback((todos: any[], shopItems: any[], habitList: any[], alarmCt: number) => {
    setAlarmCt(alarmCt);
    setHabits(Array.isArray(habitList) ? habitList : []);
    const todoList = Array.isArray(todos) ? todos : [];
    setTodoCt(countOpenTodoSeries(todoList.filter((t: any) => t.itemType !== 'alarm')));
    setShopCt(Array.isArray(shopItems) ? shopItems.filter((i: any) => !i.done).length : 0);
    setTaskCt(countOpenTodosForDate(todoList, todayKey));
    setTodayTasks(
      getTodosForDate(todoList, todayKey, { includeDone: true })
        .filter((t: any) => t.itemType !== 'alarm')
    );
  }, [todayKey]);

  const refresh = useCallback(async () => {
    try {
      const [todos, shopItems, habitList, lsTodoList] = await Promise.all([
        loadTodos().catch(() => []),
        loadShoppingItems().catch(() => []),
        loadHabits().catch(() => []),
        loadLifestyleTodos().catch(() => []),
      ]);
      setLsTodos(Array.isArray(lsTodoList) ? lsTodoList : []);

      let activeAlarms = 0;
      for (const key of ALARM_KEYS) {
        try {
          const raw = await AsyncStorage.getItem(key);
          if (!raw) continue;
          const arr = extractAlarms(JSON.parse(raw));
          if (arr.length) {
            activeAlarms = arr.filter((a: any) => a?.enabled !== false && a?.active !== false).length;
            break;
          }
        } catch {}
      }

      _lsCache = { habits: habitList, todos, shopItems, alarmCt: activeAlarms };
      _lsCacheTs = Date.now();
      applyData(todos, shopItems, habitList, activeAlarms);
    } catch {}
  }, [todayKey, applyData]);

  useFocusEffect(
    useCallback(() => {
      let mounted = true;
      if (_lsCache && Date.now() - _lsCacheTs < LS_CACHE_TTL) {
        applyData(_lsCache.todos, _lsCache.shopItems, _lsCache.habits, _lsCache.alarmCt);
        setIsLoading(false);
        refresh();
      } else {
        setIsLoading(true);
        refresh().finally(() => { if (mounted) setIsLoading(false); });
      }
      return () => { mounted = false; };
    }, [refresh, applyData])
  );

  const handleToggleHabit = useCallback(async (id: string) => {
    const updated = await toggleHabitToday(id);
    setHabits(Array.isArray(updated) ? updated : []);
  }, []);

  const handleSaveHabitReminder = useCallback(async (habit: any, time: string | null) => {
    try {
      // Cancel existing notification
      if (habit.reminderNotifId) {
        await Notifications.cancelScheduledNotificationAsync(habit.reminderNotifId).catch(() => {});
      }
      let notifId: string | null = null;
      let effectiveTime = time;
      if (time) {
        const [hour, minute] = time.split(':').map(Number);
        notifId = await Notifications.scheduleNotificationAsync({
          content: { title: `${habit.icon} ${habit.name}`, body: 'Time to complete your habit!', sound: true },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute } as any,
        }).catch(() => null);
        if (notifId === null) {
          Alert.alert('Could not set reminder', 'Check notification permissions in your device settings.');
          effectiveTime = null;
        }
      }
      const updated = await setHabitReminder(habit.id, effectiveTime, notifId);
      setHabits(Array.isArray(updated) ? updated : []);
    } catch {
      Alert.alert('Error', 'Could not save reminder. Please try again.');
    }
    setReminderModal({ visible: false, habit: null });
  }, []);

  const handleToggleTask = useCallback(async (taskId: string) => {
    await toggleTodoDone(taskId, todayKey as any);
    const updated = await loadTodos();
    const todoList = Array.isArray(updated) ? updated : [];
    setTodayTasks(
      getTodosForDate(todoList, todayKey, { includeDone: true })
        .filter((t: any) => t.itemType !== 'alarm')
    );
    setTaskCt(countOpenTodosForDate(todoList, todayKey));
  }, [todayKey]);

  const handleAddTask = useCallback(async () => {
    const title = addTitle.trim();
    if (!title || addSaving) return;
    setAddSaving(true);
    try {
      await addTodo({
        title,
        priority: 'medium',
        itemType: 'task',
        dateKey: todayKey as any,
        reminderTime: null,
        schedTime: null,
        recurrence: { type: 'none', interval: 1, weekdays: [] },
        notifId: null,
        subtasks: [],
      } as any);
      setAddTitle('');
      await refresh();
    } catch {
      Alert.alert('Error', 'Could not save task. Please try again.');
    } finally {
      setAddSaving(false);
    }
  }, [addTitle, addSaving, todayKey, refresh]);

  const handleAddLsTodo = useCallback(async () => {
    const title = lsInput.trim();
    if (!title || lsSaving) return;
    setLsSaving(true);
    try {
      const updated = await addLifestyleTodo(title);
      setLsTodos(Array.isArray(updated) ? updated : []);
      setLsInput('');
    } finally { setLsSaving(false); }
  }, [lsInput, lsSaving]);

  const handleToggleLsTodo = useCallback(async (id: string) => {
    const updated = await toggleLifestyleTodo(id);
    setLsTodos(Array.isArray(updated) ? updated : []);
  }, []);

  const handleDeleteLsTodo = useCallback((id: string) => {
    Alert.alert('Remove item?', 'This will permanently delete the to-do.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: async () => {
          const updated = await deleteLifestyleTodo(id);
          setLsTodos(Array.isArray(updated) ? updated : []);
        },
      },
    ]);
  }, []);

  const handleAddToPlanner = useCallback(async (todo: any) => {
    const dk = todayKey;
    await addTodo({ title: todo.title, priority: todo.priority, itemType: 'item', dateKey: dk as any, reminderTime: null, schedTime: null, recurrence: { type: 'none', interval: 1, weekdays: [] }, notifId: null, subtasks: [] } as any);
    Alert.alert('Added', `"${todo.title}" added to today's planner.`);
  }, [todayKey]);

  useEffect(() => {
    loadProfile().then((p: any) => setProfileName(p?.name || '')).catch(() => {});
    loadNotes().then(({ text }: any) => setNotesText(text || '')).catch(() => {});
  }, []);

  const handleNotesChange = useCallback((text: string) => {
    setNotesText(text);
    if (notesTimerRef.current) clearTimeout(notesTimerRef.current);
    notesTimerRef.current = setTimeout(() => saveNotes(text), 800);
  }, []);

  const handleGetNoteSuggestions = useCallback(async () => {
    if (!notesText.trim() || notesAiLoading) return;
    setNotesAiLoading(true);
    try {
      const results = await getNotesSuggestions({ notesText });
      setNotesSuggestions(Array.isArray(results) ? results : []);
      setSuggestModal(true);
    } catch {
      Alert.alert('Error', 'Could not get suggestions — check your connection and try again.');
    } finally {
      setNotesAiLoading(false);
    }
  }, [notesText, notesAiLoading]);

  const handleLogNoteTask = useCallback(async (suggestion: any) => {
    await addTodo({
      title: suggestion.title,
      priority: 'medium',
      itemType: 'task',
      dateKey: todayKey as any,
      reminderTime: null,
      schedTime: null,
      recurrence: { type: 'none', interval: 1, weekdays: [] },
      notifId: null,
      subtasks: [],
    } as any);
    await refresh();
    Alert.alert('Task added', `"${suggestion.title}" added to today.`);
  }, [todayKey, refresh]);

  const handleScheduleFromNote = useCallback(async (suggestion: any, time: string, mode: 'reminder' | 'alarm') => {
    try {
      const [hour, minute] = time.split(':').map(Number);
      await Notifications.scheduleNotificationAsync({
        content: {
          title: `${suggestion.icon} ${suggestion.title}`,
          body: suggestion.reason || 'From your notes',
          sound: true,
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute } as any,
      });
      Alert.alert(
        mode === 'alarm' ? 'Alarm set' : 'Reminder set',
        `"${suggestion.title}" scheduled daily at ${time}.`,
      );
    } catch {
      Alert.alert('Error', 'Could not schedule — check notification permissions.');
    }
    setTimePickerModal({ visible: false, suggestion: null, mode: null });
  }, []);

  const habitDone  = habits.filter(isDoneToday).length;
  const habitTotal = habits.length;

  const s = makeStyles(theme);

  return (
    <SafeAreaView style={[s.screen, { backgroundColor: theme.bg }]} edges={['top']}>
      <StatusBar style={theme.statusBar} />
      <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>

        {/* ── Header ── */}
        <View style={s.header}>
          <BackButton />
          <Text style={s.title}>Lifestyle</Text>
          <Text style={s.subtitle}>
            {isLoading ? 'Loading…' : [
              habitTotal > 0 ? `${habitDone}/${habitTotal} habits` : null,
              taskCt > 0 ? `${taskCt} task${taskCt !== 1 ? 's' : ''} open` : null,
            ].filter(Boolean).join(' · ') || 'All clear today 🎉'}
          </Text>
        </View>

        {/* ── Habits ── */}
        <View style={s.section}>
          <SectionHeader
            title="Habits"
            badge={habitTotal > 0 ? `${habitDone} / ${habitTotal}` : null}
            badgeColor={theme.green}
            onMore={() => router.push('/habits')}
            moreLabel="Manage"
            theme={theme}
          />

          {isLoading ? (
            <View style={s.loadingRow}>
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={s.loadingText}>Loading…</Text>
            </View>
          ) : habitTotal === 0 ? (
            <TouchableOpacity style={s.emptyCard} onPress={() => router.push('/habits')} activeOpacity={0.85}>
              <Text style={s.emptyIcon}>🎯</Text>
              <View style={{ flex: 1 }}>
                <Text style={s.emptyTitle}>No habits yet</Text>
                <Text style={s.emptySub}>Add your first habit to start building streaks.</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={theme.muted} />
            </TouchableOpacity>
          ) : (
            <>
              {habitDone === habitTotal && habitTotal > 0 && (
                <View style={[s.allDoneBanner, { backgroundColor: theme.green + '18', borderColor: theme.green + '44' }]}>
                  <Text style={s.allDoneText}>🎉 All habits done today!</Text>
                </View>
              )}
              <View style={s.habitList}>
                {(habitsExpanded ? habits : habits.slice(0, 4)).map((habit: any) => {
                  const done   = isDoneToday(habit);
                  const streak = computeStreak(habit);
                  const badge  = streakBadge(streak);
                  return (
                    <TouchableOpacity
                      key={habit.id}
                      style={[s.habitRow, { borderColor: done ? habit.color + '55' : theme.border, backgroundColor: done ? habit.color + '0d' : theme.card }]}
                      onPress={() => handleToggleHabit(habit.id)}
                      activeOpacity={0.8}
                    >
                      <View style={[s.habitIconWrap, { backgroundColor: habit.color + '22' }]}>
                        <Text style={s.habitEmoji}>{habit.icon}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[s.habitName, { color: done ? theme.subtle : theme.text, textDecorationLine: done ? 'line-through' : 'none' }]}>
                          {habit.name}
                        </Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                          {streak > 0 && (
                            <Text style={[s.habitStreak, { color: habit.color }]}>🔥 {streak} day streak</Text>
                          )}
                          {badge && <Text style={{ fontSize: 14 }}>{badge}</Text>}
                        </View>
                      </View>
                      <TouchableOpacity
                        style={s.habitBell}
                        onPress={() => setReminderModal({ visible: true, habit })}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Ionicons
                          name={habit.reminderTime ? 'notifications' : 'notifications-outline'}
                          size={16}
                          color={habit.reminderTime ? theme.accent : theme.muted}
                        />
                      </TouchableOpacity>
                      <View style={[s.habitCheck, { borderColor: done ? habit.color : theme.border, backgroundColor: done ? habit.color : 'transparent' }]}>
                        {done && <Ionicons name="checkmark" size={14} color="#fff" />}
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {habitTotal > 4 && (
                <TouchableOpacity style={s.showMoreBtn} onPress={() => setHabitsExpanded(e => !e)} activeOpacity={0.75}>
                  <Text style={[s.showMoreText, { color: theme.accent }]}>
                    {habitsExpanded ? 'Show less ↑' : `Show ${habitTotal - 4} more ↓`}
                  </Text>
                </TouchableOpacity>
              )}
            </>
          )}
        </View>

        {/* ── Today's Tasks ── */}
        <View style={s.section}>
          <SectionHeader
            title="Today"
            badge={taskCt > 0 ? `${taskCt} open` : undefined}
            badgeColor={theme.cyan}
            onMore={() => router.push('/tasks')}
            moreLabel="All tasks"
            theme={theme}
          />

          {isLoading ? (
            <View style={s.loadingRow}>
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={s.loadingText}>Loading…</Text>
            </View>
          ) : todayTasks.length === 0 ? (
            <View style={[s.emptyCard, { borderStyle: 'dashed' }]}>
              <Text style={s.emptyIcon}>✅</Text>
              <Text style={[s.emptySub, { flex: 1 }]}>Nothing due today. Add a task below.</Text>
            </View>
          ) : (
            <View style={s.taskList}>
              {todayTasks.map((task: any) => {
                const done = isTodoDoneOnDate(task, todayKey);
                const priorityColor = task.priority === 'high' ? theme.red : task.priority === 'low' ? theme.muted : theme.cyan;
                return (
                  <TouchableOpacity
                    key={task.id}
                    style={[s.taskRow, { borderColor: done ? theme.border : theme.border, backgroundColor: theme.card }]}
                    onPress={() => handleToggleTask(task.id)}
                    activeOpacity={0.8}
                  >
                    <View style={[s.taskCheck, { borderColor: done ? theme.green : priorityColor, backgroundColor: done ? theme.green : 'transparent' }]}>
                      {done && <Ionicons name="checkmark" size={13} color="#000" />}
                    </View>
                    <Text style={[s.taskTitle, { color: done ? theme.subtle : theme.text, textDecorationLine: done ? 'line-through' : 'none' }]} numberOfLines={1}>
                      {task.title}
                    </Text>
                    {!done && task.priority === 'high' && (
                      <View style={[s.priorityPip, { backgroundColor: theme.red + '22', borderColor: theme.red + '44' }]}>
                        <Text style={[s.priorityText, { color: theme.red }]}>high</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {/* Quick add */}
          <View style={[s.quickAdd, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Ionicons name="add-circle-outline" size={20} color={theme.muted} />
            <TextInput
              style={[s.quickAddInput, { color: theme.text }]}
              value={addTitle}
              onChangeText={setAddTitle}
              placeholder="Quick add task…"
              placeholderTextColor={theme.subtle}
              onSubmitEditing={handleAddTask}
              returnKeyType="done"
            />
            {addTitle.length > 0 && (
              <TouchableOpacity
                style={[s.quickAddBtn, { backgroundColor: theme.accent }]}
                onPress={handleAddTask}
                disabled={addSaving}
                activeOpacity={0.85}
              >
                {addSaving
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Text style={s.quickAddBtnText}>Add</Text>
                }
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* ── Shortcuts ── */}
        <View style={s.section}>
          <SectionHeader title="Shortcuts" theme={theme} />
          <View style={s.shortcutGrid}>
            {[
              { icon: 'cart-outline',         label: 'Shopping', value: shopCt > 0 ? shopCt : null,    sub: shopCt > 0 ? 'to buy'   : 'all clear', color: theme.accent,  route: '/shopping' },
              { icon: 'checkmark-done-outline',label: 'To Do',   value: todoCt > 0 ? todoCt : null,    sub: todoCt > 0 ? 'open'     : 'all done',  color: theme.purple,  route: '/todo'     },
              { icon: 'alarm-outline',         label: 'Alarms',  value: alarmCt > 0 ? alarmCt : null,  sub: alarmCt > 0 ? 'active'  : 'none set',  color: theme.orange,  route: '/clock'    },
              { icon: 'calendar-outline',      label: 'Calendar',value: null,                           sub: 'view',                                 color: theme.cyan,    route: '/(tabs)/calendar' },
            ].map(({ icon, label, value, sub, color, route }) => (
              <TouchableOpacity
                key={label}
                style={[s.shortcut, { backgroundColor: theme.card, borderColor: color + '35' }]}
                onPress={() => router.push(route as any)}
                activeOpacity={0.85}
              >
                <LinearGradient
                  colors={[color + '15', 'transparent']}
                  start={{ x: 0, y: 0 }} end={{ x: 1.5, y: 1.5 }}
                  style={StyleSheet.absoluteFill}
                />
                <View style={{ height: 3, borderRadius: 2, backgroundColor: color, marginBottom: 10 }} />
                <LinearGradient
                  colors={[color + '30', color + '10']}
                  style={s.shortcutIconWrap}
                  start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
                >
                  <Ionicons name={icon as any} size={22} color={color} />
                </LinearGradient>
                <Text style={[s.shortcutValue, { color: value != null ? color : theme.subtle }]}>
                  {value != null ? String(value) : '—'}
                </Text>
                <Text style={[s.shortcutLabel, { color: theme.text }]}>{label}</Text>
                <Text style={[s.shortcutSub, { color: theme.muted }]}>{sub}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* ── To-Do List ── */}
        <View style={s.section}>
          <SectionHeader
            title="To-Do List"
            badge={lsTodos.filter((t: any) => !t.done).length > 0 ? lsTodos.filter((t: any) => !t.done).length : null}
            badgeColor={theme.purple}
            theme={theme}
          />

          {lsTodos.length > 0 && (
            <View style={s.taskList}>
              {lsTodos.map((todo: any) => (
                <View key={todo.id} style={[s.taskRow, { backgroundColor: theme.card }]}>
                  <TouchableOpacity onPress={() => handleToggleLsTodo(todo.id)} style={[s.taskCheck, { borderColor: todo.done ? theme.green : theme.muted, backgroundColor: todo.done ? theme.green : 'transparent' }]}>
                    {todo.done && <Ionicons name="checkmark" size={13} color="#000" />}
                  </TouchableOpacity>
                  <Text style={[s.taskTitle, { color: todo.done ? theme.subtle : theme.text, textDecorationLine: todo.done ? 'line-through' : 'none', flex: 1 }]} numberOfLines={1}>
                    {todo.title}
                  </Text>
                  <TouchableOpacity onPress={() => handleAddToPlanner(todo)} style={s.lsAction} activeOpacity={0.75}>
                    <Text style={[s.lsActionText, { color: theme.accent }]}>+Plan</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => handleDeleteLsTodo(todo.id)} style={s.lsAction} activeOpacity={0.75}>
                    <Ionicons name="trash-outline" size={15} color={theme.red} />
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}

          <View style={[s.quickAdd, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Ionicons name="add-circle-outline" size={20} color={theme.muted} />
            <TextInput
              style={[s.quickAddInput, { color: theme.text }]}
              value={lsInput}
              onChangeText={setLsInput}
              placeholder="Add to-do…"
              placeholderTextColor={theme.subtle}
              onSubmitEditing={handleAddLsTodo}
              returnKeyType="done"
            />
            {lsInput.length > 0 && (
              <TouchableOpacity style={[s.quickAddBtn, { backgroundColor: theme.purple }]} onPress={handleAddLsTodo} disabled={lsSaving} activeOpacity={0.85}>
                {lsSaving ? <ActivityIndicator size="small" color="#fff" /> : <Text style={s.quickAddBtnText}>Add</Text>}
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* ── Notes ── */}
        <View style={s.section}>
          <SectionHeader title="Notes" theme={theme} />
          <View style={[s.notesCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <TextInput
              style={[s.notesInput, { color: theme.text }]}
              value={notesText}
              onChangeText={handleNotesChange}
              placeholder="Write anything — ideas, goals, reminders, plans…"
              placeholderTextColor={theme.subtle}
              multiline
              textAlignVertical="top"
            />
          </View>
          <TouchableOpacity
            style={[s.suggestBtn, {
              backgroundColor: notesText.trim() ? theme.accent : theme.card,
              borderColor: notesText.trim() ? 'transparent' : theme.border,
              borderWidth: 1,
              opacity: notesText.trim() ? 1 : 0.6,
            }]}
            onPress={handleGetNoteSuggestions}
            disabled={!notesText.trim() || notesAiLoading}
            activeOpacity={0.85}
          >
            {notesAiLoading ? (
              <ActivityIndicator size="small" color={notesText.trim() ? '#fff' : theme.muted} />
            ) : (
              <>
                <Ionicons name="bulb-outline" size={16} color={notesText.trim() ? '#fff' : theme.muted} />
                <Text style={[s.suggestBtnText, { color: notesText.trim() ? '#fff' : theme.muted }]}>
                  Get Suggestions
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        {/* ── Profile card ── */}
        <View style={s.section}>
          <SectionHeader title="Profile" theme={theme} />
          <TouchableOpacity
            style={[s.profileCard, { backgroundColor: theme.card, borderColor: theme.border }]}
            onPress={() => router.push('/(tabs)/profile')}
            activeOpacity={0.85}
          >
            <View style={[s.profileAvatar, { backgroundColor: theme.accent + '22' }]}>
              <Text style={[s.profileAvatarText, { color: theme.accent }]}>
                {profileName ? profileName.slice(0, 2).toUpperCase() : '👤'}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[s.profileName, { color: theme.text }]}>{profileName || 'Your profile'}</Text>
              <Text style={[s.profileSub, { color: theme.muted }]}>Edit profile, settings, and plan preferences</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={theme.muted} />
          </TouchableOpacity>
        </View>

        <View style={{ height: 32 }} />
      </ScrollView>

      {/* Habit reminder modal */}
      <Modal visible={reminderModal.visible} transparent animationType="slide" onRequestClose={() => setReminderModal({visible:false,habit:null})}>
        <Pressable style={{ flex:1, backgroundColor:'rgba(0,0,0,0.5)' }} onPress={() => setReminderModal({visible:false,habit:null})} />
        <View style={[s.shareSheet, { backgroundColor: theme.card }]}>
          <View style={s.shareHandle} />
          <Text style={[s.shareTitle, { color: theme.text }]}>
            {reminderModal.habit?.icon} {reminderModal.habit?.name} — Reminder
          </Text>
          <Text style={[s.shareSub, { color: theme.muted }]}>
            {reminderModal.habit?.reminderTime
              ? `Current: ${reminderModal.habit.reminderTime} · Tap a time to change`
              : 'Choose a daily reminder time'}
          </Text>
          <ScrollView style={{ maxHeight: 280 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 8 }}>
              {['06:00','07:00','07:30','08:00','09:00','10:00','12:00','13:00','17:00','18:00','20:00','21:00','22:00'].map(t => (
                <TouchableOpacity
                  key={t}
                  style={[s.timeChip, { borderColor: reminderModal.habit?.reminderTime === t ? theme.accent : theme.border, backgroundColor: reminderModal.habit?.reminderTime === t ? theme.accent + '22' : theme.cardInner }]}
                  onPress={() => handleSaveHabitReminder(reminderModal.habit, t)}
                  activeOpacity={0.75}
                >
                  <Text style={[s.timeChipText, { color: reminderModal.habit?.reminderTime === t ? theme.accent : theme.text }]}>{t}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
          {reminderModal.habit?.reminderTime && (
            <TouchableOpacity
              style={[s.quickAddBtn, { backgroundColor: theme.red + 'cc', marginTop: 10, paddingVertical: 12, borderRadius: 14, alignItems: 'center' }]}
              onPress={() => handleSaveHabitReminder(reminderModal.habit, null)}
              activeOpacity={0.85}
            >
              <Text style={s.quickAddBtnText}>Remove reminder</Text>
            </TouchableOpacity>
          )}
        </View>
      </Modal>

      {/* ── Note suggestions modal ── */}
      <Modal visible={suggestModal} transparent animationType="slide" onRequestClose={() => setSuggestModal(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' }} onPress={() => setSuggestModal(false)} />
        <View style={[s.shareSheet, { backgroundColor: theme.card, paddingBottom: 40 }]}>
          <View style={s.shareHandle} />
          <Text style={[s.shareTitle, { color: theme.text }]}>Suggestions from your notes</Text>
          <Text style={[s.shareSub, { color: theme.muted }]}>
            Log as a task, set a reminder, or set an alarm.
          </Text>
          <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
            {notesSuggestions.length === 0 ? (
              <Text style={[s.shareSub, { color: theme.subtle, textAlign: 'center', paddingVertical: 24 }]}>
                No suggestions generated.
              </Text>
            ) : notesSuggestions.map((sug: any, i: number) => (
              <View key={i} style={[s.sugCard, { backgroundColor: theme.cardInner, borderColor: theme.border }]}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 10 }}>
                  <Text style={{ fontSize: 22 }}>{sug.icon}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.sugTitle, { color: theme.text }]}>{sug.title}</Text>
                    <Text style={[s.sugReason, { color: theme.muted }]}>{sug.reason}</Text>
                  </View>
                </View>
                <View style={s.sugActions}>
                  <TouchableOpacity
                    style={[s.sugAction, { backgroundColor: theme.cyan + '22', borderColor: theme.cyan + '55' }]}
                    onPress={() => { handleLogNoteTask(sug); setSuggestModal(false); }}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="checkmark-circle-outline" size={14} color={theme.cyan} />
                    <Text style={[s.sugActionText, { color: theme.cyan }]}>Task</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[s.sugAction, { backgroundColor: theme.accent + '22', borderColor: theme.accent + '55' }]}
                    onPress={() => { setSuggestModal(false); setTimePickerModal({ visible: true, suggestion: sug, mode: 'reminder' }); }}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="notifications-outline" size={14} color={theme.accent} />
                    <Text style={[s.sugActionText, { color: theme.accent }]}>Reminder</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[s.sugAction, { backgroundColor: theme.orange + '22', borderColor: theme.orange + '55' }]}
                    onPress={() => { setSuggestModal(false); setTimePickerModal({ visible: true, suggestion: sug, mode: 'alarm' }); }}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="alarm-outline" size={14} color={theme.orange} />
                    <Text style={[s.sugActionText, { color: theme.orange }]}>Alarm</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </ScrollView>
        </View>
      </Modal>

      {/* ── Time picker modal (reminder / alarm) ── */}
      <Modal
        visible={timePickerModal.visible}
        transparent
        animationType="slide"
        onRequestClose={() => setTimePickerModal({ visible: false, suggestion: null, mode: null })}
      >
        <Pressable
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' }}
          onPress={() => setTimePickerModal({ visible: false, suggestion: null, mode: null })}
        />
        <View style={[s.shareSheet, { backgroundColor: theme.card }]}>
          <View style={s.shareHandle} />
          <Text style={[s.shareTitle, { color: theme.text }]}>
            {timePickerModal.mode === 'alarm' ? '⏰ Set Alarm' : '🔔 Set Reminder'}
          </Text>
          {timePickerModal.suggestion && (
            <Text style={[s.shareSub, { color: theme.muted }]} numberOfLines={1}>
              {timePickerModal.suggestion.title}
            </Text>
          )}
          <Text style={[s.shareSub, { color: theme.subtle, marginTop: -6 }]}>
            Repeats daily at the chosen time.
          </Text>
          <ScrollView style={{ maxHeight: 280 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 8 }}>
              {['05:30','06:00','06:30','07:00','07:30','08:00','09:00','10:00','12:00','13:00','17:00','18:00','19:00','20:00','21:00','22:00'].map(t => (
                <TouchableOpacity
                  key={t}
                  style={[s.timeChip, { borderColor: theme.border, backgroundColor: theme.cardInner }]}
                  onPress={() => timePickerModal.suggestion && timePickerModal.mode &&
                    handleScheduleFromNote(timePickerModal.suggestion, t, timePickerModal.mode)
                  }
                  activeOpacity={0.75}
                >
                  <Text style={[s.timeChipText, { color: theme.text }]}>{t}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
        </View>
      </Modal>

    </SafeAreaView>
  );
}

function makeStyles(theme: any) {
  return StyleSheet.create({
    screen:  { flex: 1 },
    content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40 },

    header:   { marginBottom: 20 },
    title:    { color: theme.text, fontSize: 34, fontWeight: '900', letterSpacing: -1 },
    subtitle: { color: theme.muted, fontSize: 14, fontWeight: '600', marginTop: 3 },

    section: { marginBottom: 24 },

    loadingRow:  { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 16 },
    loadingText: { color: theme.muted, fontSize: 13, fontWeight: '700' },

    emptyCard:  { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: theme.card, borderRadius: 14, borderWidth: 1, borderColor: theme.border, padding: 14 },
    emptyIcon:  { fontSize: 24 },
    emptyTitle: { color: theme.text, fontSize: 14, fontWeight: '800', marginBottom: 2 },
    emptySub:   { color: theme.muted, fontSize: 12, lineHeight: 17 },

    // Habits
    habitList:     { gap: 8 },
    habitRow:      { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 14, borderWidth: 1, padding: 12 },
    habitIconWrap: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    habitEmoji:    { fontSize: 20 },
    habitName:     { fontSize: 15, fontWeight: '800' },
    habitStreak:   { fontSize: 11, fontWeight: '700' },
    habitCheck:    { width: 28, height: 28, borderRadius: 14, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
    habitBell:     { padding: 4 },
    allDoneBanner: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, marginBottom: 10, alignItems: 'center' },
    allDoneText:   { fontSize: 14, fontWeight: '800', color: '#22c55e' },
    showMoreBtn:   { alignItems: 'center', paddingVertical: 10 },
    showMoreText:  { fontSize: 13, fontWeight: '800' },

    // Profile card
    profileCard:   { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 14, borderWidth: 1, padding: 14 },
    profileAvatar: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
    profileAvatarText: { fontSize: 18, fontWeight: '900' },
    profileName:   { fontSize: 15, fontWeight: '800', marginBottom: 2 },
    profileSub:    { fontSize: 12 },

    // Reminder time chips
    timeChip:     { borderRadius: 10, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10 },
    timeChipText: { fontSize: 14, fontWeight: '800' },

    // Tasks
    taskList:     { gap: 6, marginBottom: 10 },
    taskRow:      { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, borderWidth: 1, paddingVertical: 11, paddingHorizontal: 12 },
    taskCheck:    { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
    taskTitle:    { flex: 1, fontSize: 14, fontWeight: '700' },
    priorityPip:  { borderRadius: 6, borderWidth: 1, paddingHorizontal: 6, paddingVertical: 2 },
    priorityText: { fontSize: 10, fontWeight: '800' },

    // Quick add
    quickAdd:      { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 14, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10 },
    quickAddInput: { flex: 1, fontSize: 14, fontWeight: '600', paddingVertical: 2 },
    quickAddBtn:   { borderRadius: 8, paddingHorizontal: 14, paddingVertical: 7 },
    quickAddBtnText: { color: '#fff', fontSize: 13, fontWeight: '800' },

    // Lifestyle to-do action buttons
    lsAction:     { paddingHorizontal: 6, paddingVertical: 4 },
    lsActionText: { fontSize: 11, fontWeight: '800' },

    // Share picker
    shareSheet:     { backgroundColor: '#091427', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 32 },
    shareHandle:    { width: 40, height: 4, borderRadius: 2, backgroundColor: '#1a2a40', alignSelf: 'center', marginBottom: 14 },
    shareTitle:     { fontSize: 16, fontWeight: '900', marginBottom: 4 },
    shareSub:       { fontSize: 13, marginBottom: 14 },
    shareContact:   { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1 },
    shareAvatar:    { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
    shareAvatarText:{ fontSize: 15, fontWeight: '900' },

    // Shortcuts
    shortcutGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    shortcut:     { width: (W - 32 - 10) / 2, borderRadius: 18, borderWidth: 1, padding: 16, gap: 4, overflow: 'hidden' },
    shortcutIconWrap: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
    shortcutValue: { fontSize: 28, fontWeight: '900', lineHeight: 30 },
    shortcutLabel: { fontSize: 15, fontWeight: '900' },
    shortcutSub:   { fontSize: 11, fontWeight: '600' },

    // Notes
    notesCard:      { borderRadius: 14, borderWidth: 1, padding: 14, marginBottom: 10 },
    notesInput:     { fontSize: 14, lineHeight: 22, minHeight: 110, fontWeight: '500' },
    suggestBtn:     { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, paddingVertical: 13 },
    suggestBtnText: { fontSize: 14, fontWeight: '800' },

    // Suggestion cards
    sugCard:       { borderRadius: 14, borderWidth: 1, padding: 14, marginBottom: 10 },
    sugTitle:      { fontSize: 14, fontWeight: '800', marginBottom: 3 },
    sugReason:     { fontSize: 12, lineHeight: 17 },
    sugActions:    { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
    sugAction:     { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 7 },
    sugActionText: { fontSize: 12, fontWeight: '800' },
  });
}
