import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import BackButton from '../components/BackButton';
import { useTheme } from '../contexts/ThemeContext';
import { formatDate, loadGoalTimelines } from '../lib/goalTimeline';
import { generateProgressReport, loadProgressReports, markReportSeen } from '../lib/progressReport';

const STATUS: Record<string, { label: string; tone: 'good' | 'warn' | 'bad' | 'info' }> = {
  done: { label: 'Reached', tone: 'good' },
  ahead: { label: 'Ahead', tone: 'good' },
  on_track: { label: 'On track', tone: 'good' },
  behind: { label: 'Behind', tone: 'warn' },
  too_fast: { label: 'Too fast to be safe', tone: 'warn' },
  overdue: { label: 'Overdue', tone: 'bad' },
  no_date: { label: 'No date set', tone: 'info' },
  early: { label: 'Getting started', tone: 'info' },
};

function pace(sec: number | null) {
  if (!sec) return '—';
  return `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}/km`;
}

export default function ProgressScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [report, setReport] = useState<any>(null);
  const [timelines, setTimelines] = useState<any[]>([]);
  const [making, setMaking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [res, tl] = await Promise.all([generateProgressReport().catch(() => null), loadGoalTimelines().catch(() => [])]);
      const r = res?.report || (await loadProgressReports())[0] || null;
      setReport(r);
      setTimelines(tl);
      if (r && !r.seenAt && !r.preview) markReportSeen(r.createdAt).catch(() => {});
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const makeNow = async () => {
    setMaking(true);
    try {
      const res = await generateProgressReport({ force: true, save: false });
      setReport(res.report);
    } finally {
      setMaking(false);
    }
  };

  const tone = (t: string) => (t === 'good' ? theme.green : t === 'warn' ? theme.orange : t === 'bad' ? '#EF4444' : theme.accent);
  const card = { backgroundColor: theme.card, borderRadius: 18, borderWidth: 1, borderColor: theme.border, padding: 16, gap: 10, marginBottom: 14 } as const;
  const h = { color: theme.text, fontSize: 16, fontWeight: '900' } as const;
  const label = { color: theme.muted, fontSize: 10, fontWeight: '900', letterSpacing: 1 } as const;
  const body = { color: theme.text, fontSize: 14, lineHeight: 20 } as const;
  const muted = { color: theme.muted, fontSize: 13, lineHeight: 19 } as const;

  const Stat = ({ value, caption }: { value: string; caption: string }) => (
    <View style={{ flexGrow: 1, flexBasis: '45%', backgroundColor: theme.cardInner, borderRadius: 12, borderWidth: 1, borderColor: theme.border, padding: 12 }}>
      <Text style={{ color: theme.text, fontSize: 18, fontWeight: '900' }}>{value}</Text>
      <Text style={{ color: theme.muted, fontSize: 12, marginTop: 2 }}>{caption}</Text>
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
        <BackButton />
        <Text style={{ color: theme.text, fontSize: 26, fontWeight: '900', marginBottom: 4 }}>Progress</Text>
        <Text style={[muted, { marginBottom: 16 }]}>Your goals and your monthly review with the coach.</Text>

        {loading ? <ActivityIndicator color={theme.accent} style={{ marginTop: 40 }} /> : (
          <>
            {/* Goal timelines */}
            {timelines.length ? timelines.map(({ goal, timeline: t }: any) => {
              const st = STATUS[t.status] || STATUS.early;
              const nextCheckpoint = (t.milestones || [])[0];
              return (
                <View key={goal.id} style={card}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <Text style={[h, { flex: 1 }]} numberOfLines={2}>{goal.title}</Text>
                    <View style={{ borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: tone(st.tone) + '22', borderWidth: 1, borderColor: tone(st.tone) + '66' }}>
                      <Text style={{ color: tone(st.tone), fontSize: 11, fontWeight: '900' }}>{st.label}</Text>
                    </View>
                  </View>
                  <Text style={body}>{t.headline}</Text>
                  {t.lines.map((l: string, i: number) => <Text key={i} style={muted}>{l}</Text>)}
                  {t.current != null && t.target != null ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <Stat value={`${t.current} kg`} caption={t.kind === 'strength' ? 'Estimated max now' : 'Trend weight now'} />
                      <Stat value={`${t.target} kg`} caption={t.targetDate ? `Target · ${formatDate(t.targetDate)}` : 'Target'} />
                    </View>
                  ) : null}
                  {nextCheckpoint && nextCheckpoint.dateKey !== t.targetDate ? (
                    <Text style={muted}>Next checkpoint: {nextCheckpoint.value} kg by {formatDate(nextCheckpoint.dateKey)}</Text>
                  ) : null}
                  {t.milestones?.length > 1 ? (
                    <View style={{ gap: 4, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 8 }}>
                      <Text style={label}>CHECKPOINTS</Text>
                      {t.milestones.map((m: any) => (
                        <View key={m.dateKey} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                          <Text style={muted}>{formatDate(m.dateKey)}</Text>
                          <Text style={{ color: theme.text, fontSize: 13, fontWeight: '800' }}>{m.value} kg</Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  {t.suggestion?.type === 'move_date' ? (
                    <Text style={{ color: theme.orange, fontSize: 13, lineHeight: 19 }}>
                      Suggestion: move the target date to {formatDate(t.suggestion.dateKey)}, {t.suggestion.why}. Ask your coach in chat to change it.
                    </Text>
                  ) : null}
                </View>
              );
            }) : (
              <View style={card}>
                <Text style={h}>No measurable goal yet</Text>
                <Text style={muted}>Give a goal a target (like a goal weight, or an exercise and a target max) and a date, and Kirox will plan the pace and track it here.</Text>
                <TouchableOpacity onPress={() => router.push('/goals')}><Text style={{ color: theme.accent, fontWeight: '800' }}>Open goals →</Text></TouchableOpacity>
              </View>
            )}

            {/* Monthly report */}
            {report ? (
              <>
                <View style={[card, { borderColor: theme.accent + '55' }]}>
                  <Text style={label}>{report.preview ? 'THIS MONTH SO FAR' : 'MONTHLY REVIEW'} · {formatDate(report.periodStart).toUpperCase()} – {formatDate(report.periodEnd).toUpperCase()}</Text>
                  <Text style={[h, { fontSize: 18, lineHeight: 24 }]}>{report.headline}</Text>
                  {report.wins.length ? (
                    <View style={{ gap: 4 }}>
                      <Text style={label}>WINS</Text>
                      {report.wins.map((w: string, i: number) => <Text key={i} style={body}>✓ {w}</Text>)}
                    </View>
                  ) : null}
                  <View style={{ gap: 6 }}>
                    <Text style={label}>NEXT MONTH'S FOCUS</Text>
                    {report.focus.map((f: string, i: number) => <Text key={i} style={body}>{i + 1}. {f}</Text>)}
                  </View>
                </View>

                <View style={card}>
                  <Text style={h}>Training</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <Stat value={report.training.planned ? `${report.training.sessions}/${report.training.planned}` : String(report.training.sessions)} caption={report.training.adherence != null ? `sessions · ${report.training.adherence}%` : 'sessions'} />
                    <Stat value={String(report.training.prevSessions)} caption="sessions last month" />
                  </View>
                  {report.training.lifts.map((l: any) => (
                    <View key={l.name} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
                      <Text style={[body, { flex: 1 }]} numberOfLines={1}>{l.name}</Text>
                      <Text style={{ color: l.change > 0 ? theme.green : l.change < 0 ? theme.orange : theme.muted, fontSize: 13, fontWeight: '800' }}>
                        {l.now} kg{l.change != null ? ` (${l.change > 0 ? '+' : ''}${l.change})` : ''}
                      </Text>
                    </View>
                  ))}
                  <Text style={muted}>Lift numbers are estimated one-rep maxes from your best set.</Text>
                </View>

                {report.running ? (
                  <View style={card}>
                    <Text style={h}>Running</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <Stat value={`${report.running.km} km`} caption={`${report.running.runs} runs · last month ${report.running.prevKm} km`} />
                      <Stat value={`${report.running.longest} km`} caption="longest run" />
                      <Stat value={pace(report.running.pace)} caption={`typical pace · was ${pace(report.running.prevPace)}`} />
                    </View>
                  </View>
                ) : null}

                <View style={card}>
                  <Text style={h}>Body</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <Stat value={report.body.weightNow != null ? `${report.body.weightNow} kg` : '—'} caption={report.body.weightChange != null ? `trend · ${report.body.weightChange > 0 ? '+' : ''}${report.body.weightChange} kg this month` : 'trend weight'} />
                    <Stat value={report.body.waistChange != null ? `${report.body.waistChange > 0 ? '+' : ''}${report.body.waistChange} cm` : '—'} caption="waist change" />
                  </View>
                </View>

                {report.nutrition ? (
                  <View style={card}>
                    <Text style={h}>Food</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <Stat value={`${report.nutrition.daysLogged}/28`} caption="days logged" />
                      <Stat value={report.nutrition.avgKcal ? `${report.nutrition.avgKcal}` : '—'} caption={`avg kcal · target ${report.nutrition.kcalTarget}`} />
                      {report.nutrition.proteinTarget ? <Stat value={report.nutrition.avgProtein ? `${report.nutrition.avgProtein} g` : '—'} caption={`avg protein · target ${report.nutrition.proteinTarget} g`} /> : null}
                      {report.sleepAvg != null ? <Stat value={`${report.sleepAvg} h`} caption="avg sleep" /> : null}
                    </View>
                  </View>
                ) : null}

                <View style={card}>
                  <Text style={h}>Re-tests for next month</Text>
                  <Text style={muted}>So next month's review compares real numbers.</Text>
                  {report.retests.map((t: any) => (
                    <View key={t.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Ionicons name={t.done ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={t.done ? theme.green : theme.muted} />
                      <View style={{ flex: 1 }}>
                        <Text style={body}>{t.label}</Text>
                        <Text style={muted}>{t.detail}</Text>
                      </View>
                    </View>
                  ))}
                  <TouchableOpacity onPress={() => router.push('/(tabs)/health')} style={{ alignSelf: 'flex-start', borderRadius: 10, paddingVertical: 9, paddingHorizontal: 14, borderWidth: 1, borderColor: theme.accent + '66' }}>
                    <Text style={{ color: theme.accent, fontWeight: '800', fontSize: 13 }}>Log measurements and photos</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <View style={card}>
                <Text style={h}>Monthly review</Text>
                <Text style={muted}>Your first review arrives after 4 weeks of training or weigh-ins. Want an early look at how this month's going?</Text>
                <TouchableOpacity onPress={makeNow} disabled={making} style={{ alignSelf: 'flex-start', borderRadius: 10, paddingVertical: 9, paddingHorizontal: 14, backgroundColor: theme.accent }}>
                  {making ? <ActivityIndicator color="#fff" /> : <Text style={{ color: '#fff', fontWeight: '900', fontSize: 13 }}>Review this month so far</Text>}
                </TouchableOpacity>
              </View>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
