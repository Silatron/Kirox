import { useCallback, useState } from 'react';
import {
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { AppColors } from '../constants/theme';
import {
  loadTodos,
  updateTodo,
  deleteTodo,
  toggleTodoDone,
  isTodoDoneOnDate,
} from '../components/todoStore';

const { bg: BG, card: CARD, border: BORDER, text: TEXT, muted: MUTED, accent: ACCENT, cyan: CYAN, green: GREEN } = AppColors;

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDateLabel(dk: string) {
  if (!dk) return 'Unscheduled';
  const today = todayKey();
  const tomorrow = (() => {
    const d = new Date(); d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  if (dk === today) return 'Today';
  if (dk === tomorrow) return 'Tomorrow';
  const [y, m, day] = dk.split('-').map(Number);
  const date = new Date(y, m - 1, day);
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function isPast(dk: string) {
  return dk < todayKey();
}

export default function TasksScreen() {
  const router = useRouter();
  const [tasks, setTasks] = useState<any[]>([]);
  const [editTask, setEditTask] = useState<any>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editPriority, setEditPriority] = useState<'low' | 'normal' | 'high'>('normal');

  const load = useCallback(async () => {
    const all = await loadTodos();
    const today = todayKey();
    // Tasks: items with a dateKey (calendar-bound), not alarms, not completed today, upcoming + today
    const upcoming = (Array.isArray(all) ? all : []).filter((t: any) => {
      if (t.itemType === 'alarm') return false;
      if (t.itemType === 'todo' && !t.dateKey) return false;
      if (t.dateKey && t.dateKey < today && isTodoDoneOnDate(t, t.dateKey)) return false;
      return true;
    });
    upcoming.sort((a: any, b: any) => {
      const ka = a.dateKey || '9999';
      const kb = b.dateKey || '9999';
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    setTasks(upcoming);
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const handleToggleDone = async (task: any) => {
    const dk = task.dateKey || todayKey();
    await toggleTodoDone(task.id, dk);
    load();
  };

  const handleDelete = (task: any) => {
    Alert.alert('Delete Task', `Delete "${task.title}"?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        await deleteTodo(task.id);
        load();
      }},
    ]);
  };

  const openEdit = (task: any) => {
    setEditTask(task);
    setEditTitle(task.title || '');
    setEditDate(task.dateKey || todayKey());
    setEditPriority(task.priority || 'normal');
  };

  const handleSaveEdit = async () => {
    if (!editTask) return;
    await updateTodo(editTask.id, { title: editTitle.trim() || editTask.title, dateKey: editDate, priority: editPriority });
    setEditTask(null);
    load();
  };

  // Group tasks by date
  const groupMap = new Map<string, { label: string; dk: string; items: any[] }>();
  for (const t of tasks) {
    const dk = t.dateKey || 'unscheduled';
    if (!groupMap.has(dk)) groupMap.set(dk, { label: formatDateLabel(dk), dk, items: [] });
    groupMap.get(dk)!.items.push(t);
  }
  const grouped = Array.from(groupMap.values());

  const today = todayKey();
  const overdue = grouped.filter(g => g.dk !== 'unscheduled' && g.dk < today);
  const upcoming = grouped.filter(g => g.dk === 'unscheduled' || g.dk >= today);

  const renderGroup = (group: { label: string; dk: string; items: any[] }) => (
    <View key={group.dk} style={styles.group}>
      <Text style={[styles.groupLabel, group.dk < today && group.dk !== 'unscheduled' && { color: '#ef4444' }]}>
        {group.label}
        {group.dk < today && group.dk !== 'unscheduled' ? ' · Overdue' : ''}
      </Text>
      {group.items.map((task: any) => {
        const done = isTodoDoneOnDate(task, task.dateKey || today);
        return (
          <TouchableOpacity
            key={task.id}
            style={[styles.taskCard, done && styles.taskCardDone]}
            onPress={() => openEdit(task)}
            onLongPress={() => handleDelete(task)}
            activeOpacity={0.85}
          >
            <TouchableOpacity style={[styles.check, done && styles.checkDone]} onPress={() => handleToggleDone(task)}>
              {done && <Text style={styles.checkTick}>✓</Text>}
            </TouchableOpacity>
            <View style={styles.taskBody}>
              <Text style={[styles.taskTitle, done && styles.taskTitleDone]}>{task.title}</Text>
              {!!task.schedTime && <Text style={styles.taskMeta}>{task.schedTime}</Text>}
              {!!task.priority && task.priority !== 'normal' && (
                <View style={[styles.priorityPill, task.priority === 'high' && styles.priorityHigh, task.priority === 'low' && styles.priorityLow]}>
                  <Text style={styles.priorityText}>{task.priority}</Text>
                </View>
              )}
            </View>
            <TouchableOpacity style={styles.editBtn} onPress={() => openEdit(task)}>
              <Text style={styles.editBtnTxt}>Edit</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        );
      })}
    </View>
  );

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Text style={styles.backTxt}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Tasks</Text>
          <Text style={styles.sub}>Scheduled events · {tasks.filter((t: any) => !isTodoDoneOnDate(t, t.dateKey || today)).length} open</Text>
        </View>
        <TouchableOpacity style={styles.addBtn} onPress={() => router.push('/calendar')}>
          <Text style={styles.addBtnTxt}>+ Add</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.list}>
        {tasks.length === 0 && (
          <View style={styles.empty}>
            <Text style={styles.emptyIcon}>✅</Text>
            <Text style={styles.emptyTitle}>All clear</Text>
            <Text style={styles.emptyBody}>No upcoming tasks. Add them in the Planner.</Text>
            <TouchableOpacity style={styles.emptyBtn} onPress={() => router.push('/calendar')}>
              <Text style={styles.emptyBtnTxt}>Open Planner</Text>
            </TouchableOpacity>
          </View>
        )}

        {overdue.length > 0 && (
          <>
            <Text style={styles.sectionHeader}>Overdue</Text>
            {overdue.map(renderGroup)}
          </>
        )}

        {upcoming.length > 0 && (
          <>
            {overdue.length > 0 && <Text style={styles.sectionHeader}>Upcoming</Text>}
            {upcoming.map(renderGroup)}
          </>
        )}
        <Text style={styles.hint}>Tap to edit · Long-press to delete · Use Planner to add tasks</Text>
      </ScrollView>

      <Modal visible={!!editTask} transparent animationType="slide" onRequestClose={() => setEditTask(null)}>
        <View style={styles.overlay}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Edit Task</Text>
            <TextInput
              style={styles.input}
              value={editTitle}
              onChangeText={setEditTitle}
              placeholder="Task title"
              placeholderTextColor={MUTED}
              autoFocus
              returnKeyType="done"
            />
            <Text style={styles.fieldLabel}>Date</Text>
            <TextInput
              style={styles.input}
              value={editDate}
              onChangeText={setEditDate}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={MUTED}
              keyboardType="numeric"
            />
            <Text style={styles.fieldLabel}>Priority</Text>
            <View style={styles.priorityRow}>
              {(['low', 'normal', 'high'] as const).map(p => (
                <TouchableOpacity
                  key={p}
                  style={[styles.priorityOpt, editPriority === p && styles.priorityOptActive]}
                  onPress={() => setEditPriority(p)}
                >
                  <Text style={[styles.priorityOptTxt, editPriority === p && { color: ACCENT }]}>{p}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={styles.sheetBtns}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setEditTask(null)}>
                <Text style={styles.cancelTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveBtn} onPress={handleSaveEdit}>
                <Text style={styles.saveTxt}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: BG },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, gap: 12, borderBottomWidth: 1, borderColor: BORDER },
  backBtn: { width: 36, height: 36, borderRadius: 10, backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, alignItems: 'center', justifyContent: 'center' },
  backTxt: { color: TEXT, fontSize: 18, fontWeight: '900' },
  title: { color: TEXT, fontSize: 22, fontWeight: '900' },
  sub: { color: MUTED, fontSize: 13, marginTop: 1 },
  addBtn: { backgroundColor: ACCENT + '22', borderWidth: 1, borderColor: ACCENT + '55', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 },
  addBtnTxt: { color: ACCENT, fontWeight: '800', fontSize: 13 },

  list: { padding: 16, paddingBottom: 40 },
  sectionHeader: { color: MUTED, fontSize: 11, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 1, marginTop: 8, marginBottom: 8 },
  group: { marginBottom: 12 },
  groupLabel: { color: ACCENT, fontSize: 13, fontWeight: '900', marginBottom: 8, letterSpacing: 0.3 },

  taskCard: { backgroundColor: CARD, borderRadius: 14, borderWidth: 1, borderColor: BORDER, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 8 },
  taskCardDone: { opacity: 0.55 },
  check: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: BORDER, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  checkDone: { backgroundColor: GREEN, borderColor: GREEN },
  checkTick: { color: '#fff', fontSize: 13, fontWeight: '900' },
  taskBody: { flex: 1, gap: 4 },
  taskTitle: { color: TEXT, fontSize: 15, fontWeight: '700' },
  taskTitleDone: { textDecorationLine: 'line-through', color: MUTED },
  taskMeta: { color: MUTED, fontSize: 12 },
  priorityPill: { alignSelf: 'flex-start', backgroundColor: CYAN + '22', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2 },
  priorityHigh: { backgroundColor: '#ef444422' },
  priorityLow: { backgroundColor: '#64748b22' },
  priorityText: { color: CYAN, fontSize: 10, fontWeight: '800' },
  editBtn: { backgroundColor: ACCENT + '18', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  editBtnTxt: { color: ACCENT, fontSize: 12, fontWeight: '800' },

  empty: { alignItems: 'center', paddingVertical: 60 },
  emptyIcon: { fontSize: 48, marginBottom: 16 },
  emptyTitle: { color: TEXT, fontSize: 20, fontWeight: '900', marginBottom: 8 },
  emptyBody: { color: MUTED, fontSize: 14, textAlign: 'center', marginBottom: 24 },
  emptyBtn: { backgroundColor: ACCENT, paddingVertical: 14, paddingHorizontal: 28, borderRadius: 12 },
  emptyBtnTxt: { color: '#fff', fontWeight: '900', fontSize: 15 },
  hint: { color: MUTED, fontSize: 11, textAlign: 'center', marginTop: 16 },

  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.85)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: CARD, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 24, paddingBottom: 40, gap: 14 },
  sheetTitle: { color: TEXT, fontSize: 20, fontWeight: '900' },
  fieldLabel: { color: MUTED, fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5 },
  input: { backgroundColor: '#0a1628', borderWidth: 1, borderColor: BORDER, borderRadius: 12, padding: 14, color: TEXT, fontSize: 15 },
  priorityRow: { flexDirection: 'row', gap: 10 },
  priorityOpt: { flex: 1, backgroundColor: '#0a1628', borderWidth: 1, borderColor: BORDER, borderRadius: 10, padding: 12, alignItems: 'center' },
  priorityOptActive: { borderColor: ACCENT, backgroundColor: ACCENT + '18' },
  priorityOptTxt: { color: MUTED, fontWeight: '800', fontSize: 13 },
  sheetBtns: { flexDirection: 'row', gap: 10, marginTop: 4 },
  cancelBtn: { flex: 1, backgroundColor: '#0a1628', borderWidth: 1, borderColor: BORDER, borderRadius: 12, padding: 14, alignItems: 'center' },
  cancelTxt: { color: MUTED, fontWeight: '800' },
  saveBtn: { flex: 2, backgroundColor: ACCENT, borderRadius: 12, padding: 14, alignItems: 'center' },
  saveTxt: { color: '#fff', fontWeight: '900', fontSize: 15 },
});
