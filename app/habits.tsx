import { useCallback, useEffect, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { AppColors } from '../constants/theme';
import {
  loadHabits, addHabit, toggleHabitToday, deleteHabit,
  computeStreak, isDoneToday, HABIT_ICONS, HABIT_COLORS,
} from '../lib/habitStore';

const { bg: BG, card: CARD, border: BORDER, text: TEXT, muted: MUTED, accent: ACCENT, green: GREEN } = AppColors;
const PURPLE = '#a78bfa';

function dateKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function CompletionDots({ habit }: { habit: any }) {
  const done = new Set(habit.completions || []);
  const today = new Date();
  const dots: { key: string; filled: boolean }[] = [];
  for (let i = 27; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const k = dateKey(d);
    dots.push({ key: k, filled: done.has(k) });
  }
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 3, marginTop: 10 }}>
      {dots.map(({ key, filled }) => (
        <View
          key={key}
          style={{
            width: 9,
            height: 9,
            borderRadius: 2,
            backgroundColor: filled ? habit.color : '#0e1c2e',
            opacity: filled ? 1 : 0.7,
          }}
        />
      ))}
    </View>
  );
}

export default function HabitsScreen() {
  const router = useRouter();
  const isFocused = useIsFocused();
  const [habits, setHabits] = useState<any[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('🎯');
  const [color, setColor] = useState('#60a5fa');

  const load = useCallback(async () => {
    const h = await loadHabits();
    setHabits(Array.isArray(h) ? h : []);
  }, []);

  useEffect(() => { if (isFocused) load(); }, [isFocused, load]);

  const handleToggle = async (id: string) => {
    const next = await toggleHabitToday(id);
    setHabits(next);
  };

  const handleAdd = async () => {
    if (!name.trim()) return;
    const next = await addHabit({ name, icon, color });
    setHabits(next);
    setModalOpen(false);
    setName('');
    setIcon('🎯');
    setColor('#60a5fa');
  };

  const handleDelete = (id: string, habitName: string) => {
    Alert.alert('Delete habit', `Delete "${habitName}"?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        const next = await deleteHabit(id);
        setHabits(next);
      }},
    ]);
  };

  const doneCount = habits.filter(isDoneToday).length;

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Text style={styles.backTxt}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Habits</Text>
          {habits.length > 0 && (
            <Text style={styles.sub}>{doneCount}/{habits.length} done today</Text>
          )}
        </View>
        <TouchableOpacity style={styles.addBtn} onPress={() => setModalOpen(true)}>
          <Text style={styles.addBtnTxt}>+ New</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.list}>
        {habits.length >= 2 && (() => {
          const allCompletions = habits.flatMap(h => h.completions || []);
          const totalCompletions = allCompletions.length;
          const bestStreak = Math.max(...habits.map(h => computeStreak(h)), 0);
          const cutoff28 = new Date(); cutoff28.setDate(cutoff28.getDate() - 27);
          const last28 = habits.map(h => (h.completions || []).filter((d: string) => new Date(d) >= cutoff28).length);
          const avgRate = habits.length > 0 ? Math.round(last28.reduce((s, n) => s + n, 0) / (habits.length * 28) * 100) : 0;
          return (
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 6 }}>
              {[
                { val: String(habits.length), label: 'habits' },
                { val: `${doneCount}/${habits.length}`, label: 'today' },
                { val: `🔥 ${bestStreak}d`, label: 'best streak' },
                { val: `${avgRate}%`, label: '28-day rate' },
              ].map(item => (
                <View key={item.label} style={{ flex: 1, backgroundColor: CARD, borderRadius: 12, borderWidth: 1, borderColor: BORDER, padding: 10, alignItems: 'center' }}>
                  <Text style={{ color: TEXT, fontSize: 15, fontWeight: '900' }}>{item.val}</Text>
                  <Text style={{ color: MUTED, fontSize: 10, fontWeight: '700', marginTop: 2 }}>{item.label}</Text>
                </View>
              ))}
            </View>
          );
        })()}

        {habits.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyIcon}>🎯</Text>
            <Text style={styles.emptyTitle}>No habits yet</Text>
            <Text style={styles.emptyBody}>Add daily habits and track your streaks.</Text>
            <TouchableOpacity style={styles.emptyBtn} onPress={() => setModalOpen(true)}>
              <Text style={styles.emptyBtnTxt}>Add first habit</Text>
            </TouchableOpacity>
          </View>
        ) : (
          habits.map(habit => {
            const done = isDoneToday(habit);
            const streak = computeStreak(habit);
            return (
              <TouchableOpacity
                key={habit.id}
                style={[styles.habitCard, done && styles.habitCardDone, { borderColor: habit.color + '44' }]}
                onPress={() => handleToggle(habit.id)}
                onLongPress={() => handleDelete(habit.id, habit.name)}
                activeOpacity={0.85}
              >
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View style={[styles.habitIcon, { backgroundColor: habit.color + '22' }]}>
                      <Text style={styles.habitIconTxt}>{habit.icon}</Text>
                    </View>
                    <View style={styles.habitBody}>
                      <Text style={[styles.habitName, done && styles.habitNameDone]}>{habit.name}</Text>
                      {streak > 0 ? (
                        <Text style={[styles.habitStreak, { color: habit.color }]}>🔥 {streak} day streak</Text>
                      ) : (
                        <Text style={styles.habitStreak}>Start your streak today</Text>
                      )}
                    </View>
                    <View style={[styles.check, done && { backgroundColor: habit.color, borderColor: habit.color }]}>
                      {done && <Text style={styles.checkTick}>✓</Text>}
                    </View>
                  </View>
                  <CompletionDots habit={habit} />
                  <Text style={{ color: MUTED, fontSize: 10, fontWeight: '700', marginTop: 5 }}>
                    last 28 days · {(habit.completions || []).filter((d: string) => {
                      const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 28);
                      return new Date(d) >= cutoff;
                    }).length}/28 completed
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })
        )}
        <Text style={styles.hint}>Long-press a habit to delete it</Text>
      </ScrollView>

      <Modal visible={modalOpen} transparent animationType="slide" onRequestClose={() => setModalOpen(false)}>
        <View style={styles.overlay}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>New habit</Text>
            <TextInput
              style={styles.input}
              placeholder="Habit name…"
              placeholderTextColor={MUTED}
              value={name}
              onChangeText={setName}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={handleAdd}
            />

            <Text style={styles.pickerLabel}>Icon</Text>
            <View style={styles.iconRow}>
              {HABIT_ICONS.map(ic => (
                <TouchableOpacity
                  key={ic}
                  style={[styles.iconOption, icon === ic && styles.iconOptionActive]}
                  onPress={() => setIcon(ic)}
                >
                  <Text style={styles.iconOptionTxt}>{ic}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.pickerLabel}>Colour</Text>
            <View style={styles.colorRow}>
              {HABIT_COLORS.map(c => (
                <TouchableOpacity
                  key={c}
                  style={[styles.colorDot, { backgroundColor: c }, color === c && styles.colorDotActive]}
                  onPress={() => setColor(c)}
                />
              ))}
            </View>

            <View style={styles.sheetBtns}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setModalOpen(false)}>
                <Text style={styles.cancelTxt}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveBtn} onPress={handleAdd}>
                <Text style={styles.saveTxt}>Add Habit</Text>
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

  list: { padding: 16, gap: 10, paddingBottom: 40 },
  empty: { alignItems: 'center', paddingVertical: 60 },
  emptyIcon: { fontSize: 48, marginBottom: 16 },
  emptyTitle: { color: TEXT, fontSize: 20, fontWeight: '900', marginBottom: 8 },
  emptyBody: { color: MUTED, fontSize: 14, textAlign: 'center', marginBottom: 24, lineHeight: 20 },
  emptyBtn: { backgroundColor: ACCENT, paddingVertical: 14, paddingHorizontal: 28, borderRadius: 12 },
  emptyBtnTxt: { color: '#fff', fontWeight: '900', fontSize: 15 },

  habitCard: { backgroundColor: CARD, borderRadius: 16, borderWidth: 1, padding: 14 },
  habitCardDone: { opacity: 0.75 },
  habitIcon: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  habitIconTxt: { fontSize: 22 },
  habitBody: { flex: 1 },
  habitName: { color: TEXT, fontSize: 16, fontWeight: '800', marginBottom: 3 },
  habitNameDone: { textDecorationLine: 'line-through', color: MUTED },
  habitStreak: { color: MUTED, fontSize: 12, fontWeight: '700' },
  check: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: BORDER, alignItems: 'center', justifyContent: 'center' },
  checkTick: { color: '#fff', fontSize: 14, fontWeight: '900' },
  hint: { color: MUTED, fontSize: 11, textAlign: 'center', marginTop: 8 },

  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.85)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: CARD, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 24, paddingBottom: 40, gap: 14 },
  sheetTitle: { color: TEXT, fontSize: 20, fontWeight: '900' },
  input: { backgroundColor: '#0a1628', borderWidth: 1, borderColor: BORDER, borderRadius: 12, padding: 14, color: TEXT, fontSize: 15 },
  pickerLabel: { color: MUTED, fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5 },
  iconRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  iconOption: { width: 44, height: 44, borderRadius: 10, backgroundColor: '#0a1628', borderWidth: 1, borderColor: BORDER, alignItems: 'center', justifyContent: 'center' },
  iconOptionActive: { borderColor: ACCENT, backgroundColor: ACCENT + '22' },
  iconOptionTxt: { fontSize: 22 },
  colorRow: { flexDirection: 'row', gap: 10 },
  colorDot: { width: 32, height: 32, borderRadius: 16, borderWidth: 2, borderColor: 'transparent' },
  colorDotActive: { borderColor: '#fff' },
  sheetBtns: { flexDirection: 'row', gap: 10, marginTop: 4 },
  cancelBtn: { flex: 1, backgroundColor: '#0a1628', borderWidth: 1, borderColor: BORDER, borderRadius: 12, padding: 14, alignItems: 'center' },
  cancelTxt: { color: MUTED, fontWeight: '800' },
  saveBtn: { flex: 2, backgroundColor: ACCENT, borderRadius: 12, padding: 14, alignItems: 'center' },
  saveTxt: { color: '#fff', fontWeight: '900', fontSize: 15 },
});
