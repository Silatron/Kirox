import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    KeyboardAvoidingView,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    StatusBar,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { loadCardioLog } from '../../components/cardio/cardioStorage.js';
import {
    addTodo,
    deleteTodo,
    getOverdueTodos,
    getTodosForDate,
    isRecurringTodo,
    isTodoDoneOnDate,
    loadTodos,
    makeTodoId,
    rollOverdueToToday,
    toDateKey,
    toggleTodoDone,
    updateTodo
} from '../../components/todoStore.js';
import { loadWorkoutLog, loadWorkoutPlan } from '../../components/workoutStore.js';
import { useTheme } from '../../contexts/ThemeContext';
import {
    createDeviceEvent,
    fetchDeviceEvents,
    getDeviceCalendars,
    getDeviceSyncEnabled,
    getSavedCalendarIds,
    requestCalendarPermission,
    saveCalendarIds,
    setDeviceSyncEnabled,
} from '../../lib/deviceCalendarStore';
import { computeStreak, isDoneOnDate, loadHabits } from '../../lib/habitStore';
import {
    loadSharedWithMePlannerItems,
    toggleSharedPlannerItemDone,
} from '../../lib/sharedItemsStore';
import { getCurrentUserId } from '../../lib/threadsStore';
import { syncTodoReminders } from '../../lib/plannerReminders';
import KIcon from '../../components/ui/KIcon';

// ── Semantic / non-theme colours ──────────────────────────────────────────────
const GREEN  = '#22c55e';
const AMBER  = '#f59e0b';
const RED    = '#ef4444';
const PURPLE = '#a78bfa';
const PINK   = '#ec4899';
const CYAN   = '#06b6d4';
const GCAL   = '#10b981';

const DAYS_BEFORE = 14;
const DAYS_AFTER  = 90;

const REMINDER_OPTIONS: { label: string; value: number | null }[] = [
  { label: 'None',   value: null },
  { label: '15 min', value: 15 },
  { label: '30 min', value: 30 },
  { label: '1 hour', value: 60 },
  { label: '2 hrs',  value: 120 },
  { label: '3 hrs',  value: 180 },
  { label: '6 hrs',  value: 360 },
  { label: '12 hrs', value: 720 },
  { label: '1 day',  value: 1440 },
  { label: '2 days', value: 2880 },
  { label: '1 week', value: 10080 },
];

async function scheduleReminderNotif(title: string, dateKey: string, reminderTime: string | null, offsetMinutes: number): Promise<string | null> {
  try {
    const [year, month, day] = dateKey.split('-').map(Number);
    let fireDate = new Date(year, month - 1, day, 9, 0, 0);
    if (reminderTime) {
      const [h, m] = reminderTime.split(':').map(Number);
      fireDate = new Date(year, month - 1, day, h, m, 0);
    }
    fireDate = new Date(fireDate.getTime() - offsetMinutes * 60 * 1000);
    if (fireDate.getTime() <= Date.now()) return null;
    return await Notifications.scheduleNotificationAsync({
      content: {
        title: '⏰ Reminder',
        body: title,
        sound: true,
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: fireDate },
    });
  } catch {
    return null;
  }
}

async function cancelReminderNotif(notifId: string | null | undefined) {
  if (!notifId) return;
  try { await Notifications.cancelScheduledNotificationAsync(notifId); } catch {}
}
const WEEK_LABELS = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const WEEK_JS_DAYS = [1,2,3,4,5,6,0];

const ACTIVITY_LABELS: Record<string,string> = {
  run:'Run', walk:'Walk', bike:'Cycle',
  treadmill:'Treadmill', rower:'Rowing',
  skierg:'SkiErg', stair:'Stair Climber', other:'Cardio',
};

type Priority = 'low'|'medium'|'high';
type RecurType = 'none'|'daily'|'weekly'|'monthly';
type AddMode = 'item'|'alarm';

// ── Helpers ───────────────────────────────────────────────────────────────────
function sod(d: Date): Date { const o=new Date(d); o.setHours(0,0,0,0); return o; }
function addDays(d: Date, n: number): Date { const o=new Date(d); o.setDate(o.getDate()+n); return o; }
function fmt(d: Date): string {
  const y=d.getFullYear(), m=String(d.getMonth()+1).padStart(2,'0'), day=String(d.getDate()).padStart(2,'0');
  return `${y}-${m}-${day}`;
}
function fmtDur(s: number): string|null {
  if(!s||s<5) return null;
  const m=Math.floor(s/60), h=Math.floor(m/60);
  return h>0?`${h}h ${m%60}m`:`${m}m`;
}
function fmtDist(m: number): string|null {
  if(!m||m<=0) return null;
  return m>=1000?`${(m/1000).toFixed(2)} km`:`${Math.round(m)} m`;
}
function priorityColor(p: string, theme: any) { return p==='high'?RED:p==='low'?GREEN:theme.orange; }
function pad2(n: number) { return String(n).padStart(2,'0'); }
function fmt12(time: string|null): string|null {
  if (!time) return null;
  const [h, m] = time.split(':').map(Number);
  if (isNaN(h) || isNaN(m)) return null;
  const period = h >= 12 ? 'pm' : 'am';
  const hour = h % 12 || 12;
  return `${hour}:${String(m).padStart(2,'0')}${period}`;
}

function getMonthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const startDow = (first.getDay()+6)%7;
  const start = addDays(first, -startDow);
  const grid: Date[] = [];
  for(let i=0;i<42;i++) grid.push(addDays(start,i));
  return grid;
}

type DayPreview = { label:string; shortLabel:string; color:string; sortKey?:string };
type DayMark = { total:number; todo:number; workout:number; cardio:number; device:number; previews:DayPreview[] };

function buildDotColors(mark?: DayMark, accent?: string): string[] {
  const safe = mark || { total:0, todo:0, workout:0, cardio:0, device:0, previews:[] };
  const out:string[] = [];
  for (let i = 0; i < Math.min(safe.todo, 2); i += 1) out.push(accent || '#60A5FA');
  for (let i = 0; i < Math.min(safe.workout, 2); i += 1) out.push(AMBER);
  for (let i = 0; i < Math.min(safe.cardio, 2); i += 1) out.push(CYAN);
  for (let i = 0; i < Math.min(safe.device ?? 0, 2); i += 1) out.push(GCAL);
  return out.slice(0, 3);
}

// ── Recurrence picker ─────────────────────────────────────────────────────────
function RecurrencePicker({ recurType, setRecurType, recurInterval, setRecurInterval, recurDays, setRecurDays }: {
  recurType: RecurType; setRecurType: (t:RecurType)=>void;
  recurInterval: number; setRecurInterval: (n:number)=>void;
  recurDays: number[]; setRecurDays: (d:number[])=>void;
}) {
  const { theme } = useTheme();
  const rp = useMemo(() => StyleSheet.create({
    wrap:  { marginBottom:14 },
    label: { color:theme.muted, fontSize:11, fontWeight:'700', textTransform:'uppercase', letterSpacing:0.5, marginBottom:8 },
    typeRow: { flexDirection:'row', gap:6, marginBottom:10 },
    chip: { flex:1, borderWidth:1, borderColor:theme.border, borderRadius:10, paddingVertical:8, alignItems:'center' },
    chipActive: { borderColor:theme.accent, backgroundColor:theme.accent+'22' },
    chipText: { color:theme.muted, fontSize:12, fontWeight:'700' },
    chipTextActive: { color:theme.accent },
    intervalRow: { flexDirection:'row', alignItems:'center', gap:10 },
    intervalLabel: { color:theme.muted, fontSize:13, fontWeight:'600' },
    intervalNum: { color:theme.text, fontSize:16, fontWeight:'800', minWidth:28, textAlign:'center' },
    stepBtn: { width:32, height:32, borderRadius:16, backgroundColor:theme.border, justifyContent:'center', alignItems:'center' },
    stepBtnText: { color:theme.text, fontSize:18, fontWeight:'700', lineHeight:22 },
    daysRow: { flexDirection:'row', gap:6 },
    dayChip: { flex:1, aspectRatio:1, borderRadius:999, borderWidth:1, borderColor:theme.border, justifyContent:'center', alignItems:'center' },
    dayChipOn: { backgroundColor:theme.accent, borderColor:theme.accent },
    dayChipText: { color:theme.muted, fontSize:12, fontWeight:'800' },
    dayChipTextOn: { color:'#fff' },
  }), [theme]);

  const types: {label:string; value:RecurType}[] = [
    {label:'Once', value:'none'},
    {label:'Daily', value:'daily'},
    {label:'Weekly', value:'weekly'},
    {label:'Monthly', value:'monthly'},
  ];
  const toggleDay = (jsDay: number) => {
    setRecurDays(recurDays.includes(jsDay) ? recurDays.filter(d=>d!==jsDay) : [...recurDays, jsDay]);
  };
  return (
    <View style={rp.wrap}>
      <Text style={rp.label}>Repeats</Text>
      <View style={rp.typeRow}>
        {types.map(t=>(
          <TouchableOpacity key={t.value} style={[rp.chip, recurType===t.value&&rp.chipActive]} onPress={()=>setRecurType(t.value)} activeOpacity={0.7}>
            <Text style={[rp.chipText, recurType===t.value&&rp.chipTextActive]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {recurType==='daily' && (
        <View style={rp.intervalRow}>
          <Text style={rp.intervalLabel}>Every</Text>
          <TouchableOpacity onPress={()=>setRecurInterval(Math.max(1,recurInterval-1))} style={rp.stepBtn}><Text style={rp.stepBtnText}>−</Text></TouchableOpacity>
          <Text style={rp.intervalNum}>{recurInterval}</Text>
          <TouchableOpacity onPress={()=>setRecurInterval(recurInterval+1)} style={rp.stepBtn}><Text style={rp.stepBtnText}>+</Text></TouchableOpacity>
          <Text style={rp.intervalLabel}>day{recurInterval!==1?'s':''}</Text>
        </View>
      )}
      {recurType==='weekly' && (
        <View style={rp.daysRow}>
          {WEEK_LABELS.map((lbl,i)=>{
            const jsDay = WEEK_JS_DAYS[i];
            const on = recurDays.includes(jsDay);
            return (
              <TouchableOpacity key={lbl} style={[rp.dayChip, on&&rp.dayChipOn]} onPress={()=>toggleDay(jsDay)} activeOpacity={0.7}>
                <Text style={[rp.dayChipText, on&&rp.dayChipTextOn]}>{lbl.slice(0,1)}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
      {recurType==='monthly' && (
        <View style={rp.intervalRow}>
          <Text style={rp.intervalLabel}>Every</Text>
          <TouchableOpacity onPress={()=>setRecurInterval(Math.max(1,recurInterval-1))} style={rp.stepBtn}><Text style={rp.stepBtnText}>−</Text></TouchableOpacity>
          <Text style={rp.intervalNum}>{recurInterval}</Text>
          <TouchableOpacity onPress={()=>setRecurInterval(recurInterval+1)} style={rp.stepBtn}><Text style={rp.stepBtnText}>+</Text></TouchableOpacity>
          <Text style={rp.intervalLabel}>month{recurInterval!==1?'s':''}</Text>
        </View>
      )}
    </View>
  );
}

// ── Time picker ───────────────────────────────────────────────────────────────
function TimePicker({ hour, setHour, minute, setMinute }: {
  hour:number; setHour:(n:number)=>void;
  minute:number; setMinute:(n:number)=>void;
}) {
  const { theme } = useTheme();
  const tp = useMemo(() => StyleSheet.create({
    wrap: { marginBottom:14 },
    label: { color:theme.muted, fontSize:11, fontWeight:'700', textTransform:'uppercase', letterSpacing:0.5, marginBottom:8 },
    row: { flexDirection:'row', alignItems:'center', gap:12 },
    unit: { alignItems:'center', gap:4 },
    arrow: { padding:8 },
    arrowText: { color:theme.muted, fontSize:16, fontWeight:'700' },
    num: { color:theme.text, fontSize:30, fontWeight:'900', minWidth:56, textAlign:'center', backgroundColor:theme.card, borderRadius:12, paddingVertical:8 },
    colon: { color:theme.text, fontSize:30, fontWeight:'900', marginBottom:4 },
  }), [theme]);
  return (
    <View style={tp.wrap}>
      <Text style={tp.label}>Time</Text>
      <View style={tp.row}>
        <View style={tp.unit}>
          <TouchableOpacity onPress={()=>setHour((hour+1)%24)} style={tp.arrow}><Text style={tp.arrowText}>▲</Text></TouchableOpacity>
          <Text style={tp.num}>{pad2(hour)}</Text>
          <TouchableOpacity onPress={()=>setHour((hour+23)%24)} style={tp.arrow}><Text style={tp.arrowText}>▼</Text></TouchableOpacity>
        </View>
        <Text style={tp.colon}>:</Text>
        <View style={tp.unit}>
          <TouchableOpacity onPress={()=>setMinute((minute+5)%60)} style={tp.arrow}><Text style={tp.arrowText}>▲</Text></TouchableOpacity>
          <Text style={tp.num}>{pad2(minute)}</Text>
          <TouchableOpacity onPress={()=>setMinute((minute+55)%60)} style={tp.arrow}><Text style={tp.arrowText}>▼</Text></TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

// ── Monthly grid ──────────────────────────────────────────────────────────────
function MonthGrid({ year, month, selectedKey, todayKey, markedDates, onSelect, onPrev, onNext }: {
  year:number; month:number; selectedKey:string; todayKey:string;
  markedDates:Record<string,DayMark>;
  onSelect:(d:Date)=>void; onPrev:()=>void; onNext:()=>void;
}) {
  const { theme } = useTheme();
  const mg = useMemo(() => StyleSheet.create({
    wrap:      { backgroundColor:theme.card, borderBottomWidth:1, borderBottomColor:theme.border, paddingBottom:8 },
    nav:       { flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:16, paddingTop:14, paddingBottom:12 },
    navBtn:    { width:40, height:40, borderRadius:20, backgroundColor:theme.cardInner, borderWidth:1, borderColor:theme.border, justifyContent:'center', alignItems:'center' },
    arrow:     { color:theme.text, fontSize:24, fontWeight:'600', lineHeight:28 },
    titleWrap: { alignItems:'center' },
    titleYear: { color:theme.muted, fontSize:11, fontWeight:'800', letterSpacing:1.5, textTransform:'uppercase', marginBottom:1 },
    title:     { color:theme.text, fontSize:22, fontWeight:'900', letterSpacing:-0.3 },
    weekRow:   { flexDirection:'row', paddingHorizontal:8, marginBottom:6 },
    weekLbl:   { flex:1, textAlign:'center', color:theme.subtle, fontSize:11, fontWeight:'700', letterSpacing:0.3 },
    grid:      { paddingHorizontal:6 },
    row:       { flexDirection:'row', marginBottom:6 },
    // Each cell is a fixed-height square — no variable heights, no text to cut off
    cell:      { flex:1, height:56, borderRadius:12, marginHorizontal:2, alignItems:'center', justifyContent:'space-between', paddingVertical:7 },
    cellMark:  { backgroundColor:theme.cardInner+'80' },
    cellToday: { borderWidth:2, borderColor:theme.orange, backgroundColor:theme.orange+'12' },
    cellSel:   { backgroundColor:theme.accent, shadowColor:theme.accent, shadowOpacity:0.45, shadowRadius:10, shadowOffset:{width:0,height:3}, elevation:6 },
    cellOut:   { opacity:0.25 },
    num:       { color:theme.text, fontSize:14, fontWeight:'800' },
    numSel:    { color:'#fff' },
    numToday:  { color:theme.orange, fontWeight:'900' },
    numOut:    { color:theme.muted, fontWeight:'600' },
    dots:      { flexDirection:'row', alignItems:'center', gap:3, height:8 },
    dot:       { width:5, height:5, borderRadius:3 },
    todayDot:  { width:5, height:5, borderRadius:3, backgroundColor:theme.orange },
  }), [theme]);

  const weeks = useMemo(() => {
    const grid = getMonthGrid(year, month);
    const rows: Date[][] = [];
    for (let i = 0; i < grid.length; i += 7) rows.push(grid.slice(i, i + 7));
    return rows;
  }, [year, month]);

  const monthName = new Date(year,month,1).toLocaleDateString(undefined,{month:'long'});
  return (
    <View style={mg.wrap}>
      {/* Navigation */}
      <View style={mg.nav}>
        <TouchableOpacity onPress={onPrev} style={mg.navBtn} activeOpacity={0.7}>
          <Text style={mg.arrow}>‹</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => onSelect(sod(new Date()))} activeOpacity={0.75} style={mg.titleWrap}>
          <Text style={mg.titleYear}>{year}</Text>
          <Text style={mg.title}>{monthName}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={onNext} style={mg.navBtn} activeOpacity={0.7}>
          <Text style={mg.arrow}>›</Text>
        </TouchableOpacity>
      </View>

      {/* Day-of-week headers */}
      <View style={mg.weekRow}>
        {WEEK_LABELS.map(d => <Text key={d} style={mg.weekLbl}>{d}</Text>)}
      </View>

      {/* Calendar grid — fixed 56px rows, dots not text */}
      <View style={mg.grid}>
        {weeks.map((week, wi) => (
          <View key={`w${wi}`} style={mg.row}>
            {week.map(d => {
              const key = fmt(d);
              const isSel   = key === selectedKey;
              const isToday = key === todayKey;
              const isOut   = d.getMonth() !== month;
              const mark    = markedDates[key];
              const dots    = buildDotColors(mark, theme.accent);
              return (
                <TouchableOpacity
                  key={key}
                  style={[
                    mg.cell,
                    mark && !isSel && mg.cellMark,
                    isToday && !isSel && mg.cellToday,
                    isSel && mg.cellSel,
                    isOut && mg.cellOut,
                  ]}
                  onPress={() => onSelect(sod(d))}
                  activeOpacity={isOut ? 0.35 : 0.72}
                >
                  <Text style={[mg.num, isSel && mg.numSel, isToday && !isSel && mg.numToday, isOut && mg.numOut]}>
                    {d.getDate()}
                  </Text>
                  {/* Coloured dots — up to 3, no text so nothing gets cut off */}
                  <View style={mg.dots}>
                    {dots.map((c, i) => (
                      <View key={i} style={[mg.dot, { backgroundColor: isSel ? 'rgba(255,255,255,0.75)' : c }]} />
                    ))}
                    {!dots.length && isToday && (
                      <View style={mg.todayDot} />
                    )}
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

// ── Event card ────────────────────────────────────────────────────────────────
function EventCard({icon,color,title,time,sub,badge,onPress,onToggleDone,done=false}:any) {
  const { theme } = useTheme();
  const ev = useMemo(() => StyleSheet.create({
    card:      { flexDirection:'row', alignItems:'center', backgroundColor:theme.cardInner, borderWidth:1, borderColor:theme.border, borderLeftWidth:4, borderRadius:16, paddingVertical:12, paddingHorizontal:12, marginBottom:8, gap:12 },
    cardDone:  { opacity:0.52 },
    iconWrap:  { width:40, height:40, borderRadius:20, justifyContent:'center', alignItems:'center', flexShrink:0 },
    iconText:  { fontSize:18 },
    body:      { flex:1 },
    title:     { color:theme.text, fontSize:15, fontWeight:'800', lineHeight:21 },
    titleDone: { color:theme.muted, textDecorationLine:'line-through' as const },
    meta:      { flexDirection:'row', alignItems:'center', flexWrap:'wrap', gap:6, marginTop:4 },
    timePill:  { flexDirection:'row', alignItems:'center', backgroundColor:theme.accent+'18', borderWidth:1, borderColor:theme.accent+'40', borderRadius:999, paddingHorizontal:8, paddingVertical:2 },
    timeText:  { color:theme.accent, fontSize:11, fontWeight:'800' },
    timeDone:  { color:theme.muted, backgroundColor: theme.border, borderColor: theme.border },
    sub:       { color:theme.muted, fontSize:12 },
    badge:     { borderWidth:1, borderRadius:12, paddingHorizontal:9, paddingVertical:4, flexShrink:0 },
    badgeText: { fontSize:10, fontWeight:'800' },
    circle:    { width:28, height:28, borderRadius:14, borderWidth:2, justifyContent:'center', alignItems:'center', flexShrink:0 },
    checkText: { color:'#fff', fontSize:13, fontWeight:'900', lineHeight:16 },
  }), [theme]);

  const rightEl = onToggleDone ? (
    <TouchableOpacity
      onPress={onToggleDone}
      hitSlop={{ top:12, bottom:12, left:12, right:12 }}
      activeOpacity={0.65}
      style={[ev.circle, done
        ? { backgroundColor: color, borderColor: color }
        : { borderColor: theme.border }]}
    >
      {done && <Text style={ev.checkText}>✓</Text>}
    </TouchableOpacity>
  ) : badge ? (
    <View style={[ev.badge, {backgroundColor:color+(done?'14':'25'), borderColor:color+(done?'33':'60')}]}>
      <Text style={[ev.badgeText, {color:done?theme.muted:color}]}>{badge}</Text>
    </View>
  ) : null;

  const Inner = (
    <View style={[ev.card, {borderLeftColor:color}, done && ev.cardDone]}>
      <View style={[ev.iconWrap, {backgroundColor:color+(done?'1A':'30')}]}>
        <KIcon name={icon} size={19} color={done ? theme.muted : color} />
      </View>
      <View style={ev.body}>
        <Text style={[ev.title, done && ev.titleDone]} numberOfLines={2}>{title}</Text>
        {(time || sub) ? (
          <View style={ev.meta}>
            {time ? (
              <View style={[ev.timePill, done && ev.timeDone]}>
                <Text style={[ev.timeText, done && {color:theme.muted}]}>{time}</Text>
              </View>
            ) : null}
            {sub ? <Text style={ev.sub} numberOfLines={1}>{sub}</Text> : null}
          </View>
        ) : null}
      </View>
      {rightEl}
    </View>
  );
  return onPress
    ? <TouchableOpacity onPress={onPress} activeOpacity={0.72}>{Inner}</TouchableOpacity>
    : Inner;
}


// ── Add / Edit sheet ──────────────────────────────────────────────────────────
function ItemSheet({ visible, mode, editItem, initialDateKey, todayKey, onClose, onSave, onDelete, onToggleDone }: {
  visible: boolean;
  mode: AddMode | null;
  editItem: any | null;
  initialDateKey: string;
  todayKey: string;
  onClose: () => void;
  onSave: (data: { title:string; priority:Priority; itemType:string; reminderTime:string|null; schedTime:string|null; recurrence:any; dateKey:string; reminderOffset:number|null; syncToDevice:boolean }) => void;
  onDelete: () => void;
  onToggleDone: () => void;
}) {
  const { theme } = useTheme();
  const isEdit = !!editItem;
  const [title,         setTitle]         = useState('');
  const [priority,      setPriority]      = useState<Priority>('medium');
  const [recurType,     setRecurType]     = useState<RecurType>('none');
  const [recurInterval, setRecurInterval] = useState(1);
  const [recurDays,     setRecurDays]     = useState<number[]>([]);
  const [hour,          setHour]          = useState(8);
  const [minute,        setMinute]        = useState(0);
  const [saving,        setSaving]        = useState(false);
  const [confirming,    setConfirming]    = useState(false);
  const [dateKey,       setDateKey]       = useState(initialDateKey);
  const [datePicking,    setDatePicking]   = useState(false);
  const [pickerYear,     setPickerYear]    = useState(new Date().getFullYear());
  const [pickerMonth,    setPickerMonth]   = useState(new Date().getMonth());
  const [reminderOffset, setReminderOffset] = useState<number|null>(null);
  const [schedHour,      setSchedHour]      = useState(9);
  const [schedMinute,    setSchedMinute]    = useState(0);
  const [schedTimeOn,    setSchedTimeOn]    = useState(false);
  const [syncToDevice,   setSyncToDevice]   = useState(false);
  const [devSyncAvail,   setDevSyncAvail]   = useState(false);

  const sh = useMemo(() => StyleSheet.create({
    overlay: { flex:1, backgroundColor:'rgba(0,0,0,0.7)', justifyContent:'flex-end' },
    sheet:   { backgroundColor:theme.card, borderTopLeftRadius:28, borderTopRightRadius:28, paddingHorizontal:20, paddingBottom:44, paddingTop:14, borderTopWidth:1, borderColor:theme.border },
    handle:  { width:40, height:4, backgroundColor:theme.border, borderRadius:2, alignSelf:'center', marginBottom:20 },
    titleRow:  { flexDirection:'row', alignItems:'center', gap:12, marginBottom:16 },
    modeIconWrap: { width:44, height:44, borderRadius:22, justifyContent:'center', alignItems:'center' },
    modeIcon:  { fontSize:22 },
    modeTitle: { color:theme.text, fontSize:18, fontWeight:'900' },
    datePickerRow: { flexDirection:'row', alignItems:'center', gap:6, marginTop:3 },
    dateLabel: { color:theme.accent, fontSize:12, fontWeight:'700' },
    dateArrow: { color:theme.muted, fontSize:10 },
    inlineCal: { borderRadius:14, overflow:'hidden', marginBottom:14, borderWidth:1, borderColor:theme.border },
    input: { backgroundColor:theme.cardInner, borderWidth:1.5, borderRadius:14, color:theme.text, fontSize:16, fontWeight:'600', paddingHorizontal:16, paddingVertical:14, marginBottom:16 },
    sectionLabel: { color:theme.muted, fontSize:11, fontWeight:'700', textTransform:'uppercase', letterSpacing:0.5, marginBottom:8 },
    priorityRow: { flexDirection:'row', gap:8, marginBottom:16 },
    chip:         { flex:1, borderWidth:1, borderColor:theme.border, borderRadius:10, paddingVertical:9, alignItems:'center' },
    chipActive:   { borderColor:theme.accent, backgroundColor:theme.accent+'22' },
    chipText:     { color:theme.muted, fontSize:12, fontWeight:'700' },
    chipTextActive: { color:theme.accent },
    saveBtn:    { borderRadius:14, paddingVertical:15, alignItems:'center', marginTop:4 },
    saveBtnOff: { opacity:0.35 },
    saveBtnText:{ color:'#fff', fontSize:15, fontWeight:'900' },
    doneBtn:     { borderWidth:1, borderColor:theme.border, borderRadius:10, paddingHorizontal:12, paddingVertical:7 },
    doneBtnActive: { borderColor:GREEN+'66', backgroundColor:GREEN+'18' },
    doneBtnText:   { color:theme.muted, fontSize:12, fontWeight:'700' },
    deleteBtn:     { alignItems:'center', paddingVertical:14, marginTop:4 },
    deleteBtnText: { color:RED, fontSize:14, fontWeight:'700' },
    confirmRow:    { flexDirection:'row', alignItems:'center', gap:8, marginTop:10 },
    confirmText:   { color:theme.muted, fontSize:13, flex:1 },
    confirmYes:    { backgroundColor:RED, borderRadius:10, paddingHorizontal:16, paddingVertical:9 },
    confirmYesText:{ color:'#fff', fontSize:13, fontWeight:'900' },
    confirmNo:     { borderWidth:1, borderColor:theme.border, borderRadius:10, paddingHorizontal:16, paddingVertical:9 },
    confirmNoText: { color:theme.muted, fontSize:13, fontWeight:'700' },
    schedTimeRow:  { flexDirection:'row', alignItems:'center', justifyContent:'space-between', marginBottom:8 },
  }), [theme]);

  useEffect(() => {
    if (!visible) return;
    setSaving(false); setConfirming(false); setDatePicking(false);
    const dk = initialDateKey || todayKey;
    setDateKey(dk);
    const d = new Date(dk + 'T00:00:00');
    setPickerYear(d.getFullYear()); setPickerMonth(d.getMonth());
    if (editItem) {
      setTitle(editItem.title || '');
      setPriority(editItem.priority || 'medium');
      const rec = editItem.recurrence || {};
      setRecurType(rec.type || 'none');
      setRecurInterval(rec.interval || 1);
      setRecurDays(rec.weekdays || []);
      if (editItem.reminderTime) {
        const [h,m] = editItem.reminderTime.split(':').map(Number);
        setHour(isNaN(h)?8:h); setMinute(isNaN(m)?0:m);
      } else { setHour(8); setMinute(0); }
      setReminderOffset(editItem.reminderOffset ?? null);
      if (editItem.schedTime) {
        const [sh,sm] = editItem.schedTime.split(':').map(Number);
        setSchedHour(isNaN(sh)?9:sh); setSchedMinute(isNaN(sm)?0:sm);
        setSchedTimeOn(true);
      } else { setSchedHour(9); setSchedMinute(0); setSchedTimeOn(false); }
    } else {
      setTitle(''); setPriority('medium'); setRecurType('none');
      setRecurInterval(1); setRecurDays([]); setHour(8); setMinute(0);
      setReminderOffset(null); setSchedHour(9); setSchedMinute(0); setSchedTimeOn(false);
    }
    setSyncToDevice(false);
    getDeviceSyncEnabled().then(on => setDevSyncAvail(on)).catch(() => {});
  }, [visible, editItem, initialDateKey, todayKey]);

  const derivedMode: AddMode = mode ?? (editItem?.reminderTime ? 'alarm' : 'item');
  const modeConfig: Record<string, any> = {
    item:  { label:'Item',  icon:'📋', color:theme.accent, showRecur:true,  showTime:false, showSchedTime:true  },
    alarm: { label:'Alarm', icon:'🔔', color:theme.orange,  showRecur:true,  showTime:true,  showSchedTime:false },
  };
  const cfg = modeConfig[derivedMode];

  const handleSave = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      const recurrence = recurType === 'none'
        ? { type:'none', interval:1, weekdays:[] }
        : { type:recurType, interval:recurInterval, weekdays:recurDays };
      const reminderTime = cfg.showTime ? `${pad2(hour)}:${pad2(minute)}` : null;
      const schedTime = cfg.showSchedTime && schedTimeOn ? `${pad2(schedHour)}:${pad2(schedMinute)}` : null;
      onSave({ title:title.trim(), priority, itemType:derivedMode, reminderTime, schedTime, recurrence, dateKey, reminderOffset, syncToDevice } as any);
    } finally { setSaving(false); }
  };

  const isDone = editItem ? isTodoDoneOnDate(editItem, dateKey || '') : false;

  const dateDisplay = (() => {
    try {
      return new Date(dateKey + 'T00:00:00').toLocaleDateString(undefined, { weekday:'short', day:'numeric', month:'short', year:'numeric' });
    } catch { return dateKey; }
  })();

  const prevPickerMonth = () => { if(pickerMonth===0){if(pickerYear<=2020)return;setPickerYear(y=>y-1);setPickerMonth(11);}else{setPickerMonth(m=>m-1);} };
  const nextPickerMonth = () => { if(pickerMonth===11){if(pickerYear>=2030)return;setPickerYear(y=>y+1);setPickerMonth(0);}else{setPickerMonth(m=>m+1);} };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':'height'} style={{flex:1}}>
        <Pressable style={sh.overlay} onPress={onClose}>
          <Pressable style={sh.sheet} onPress={()=>{}}>
            <View style={sh.handle}/>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} bounces={false}>

              {/* Header */}
              <View style={sh.titleRow}>
                <View style={[sh.modeIconWrap,{backgroundColor:cfg.color+'22'}]}>
                  <KIcon name={cfg.icon} size={22} color={cfg.color} />
                </View>
                <View style={{flex:1}}>
                  <Text style={sh.modeTitle}>{isEdit?`Edit ${cfg.label}`:`New ${cfg.label}`}</Text>
                  <TouchableOpacity onPress={()=>setDatePicking(v=>!v)} style={sh.datePickerRow} activeOpacity={0.7}>
                    <KIcon name="calendar-outline" size={14} color={theme.muted} />
                    <Text style={sh.dateLabel}>{dateDisplay}</Text>
                    <Text style={sh.dateArrow}>{datePicking?'▲':'▼'}</Text>
                  </TouchableOpacity>
                </View>
                {isEdit && (
                  <TouchableOpacity onPress={onToggleDone} style={[sh.doneBtn,isDone&&sh.doneBtnActive]} activeOpacity={0.75}>
                    <Text style={[sh.doneBtnText,isDone&&{color:GREEN}]}>{isDone?'✓ Done':'Mark done'}</Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Inline date picker */}
              {datePicking && (
                <View style={sh.inlineCal}>
                  <MonthGrid
                    year={pickerYear} month={pickerMonth}
                    selectedKey={dateKey} todayKey={todayKey}
                    markedDates={{}}
                    onSelect={d=>{ setDateKey(fmt(d)); setDatePicking(false); }}
                    onPrev={prevPickerMonth} onNext={nextPickerMonth}
                  />
                </View>
              )}

              {/* Title input */}
              <TextInput
                style={[sh.input,{borderColor:cfg.color+'55'}]}
                placeholder={derivedMode==='alarm'?'Alarm name…':'Item title…'}
                placeholderTextColor={theme.muted}
                value={title}
                onChangeText={setTitle}
                returnKeyType="done"
                onSubmitEditing={handleSave}
              />

              {/* Priority */}
              <Text style={sh.sectionLabel}>Priority</Text>
              <View style={sh.priorityRow}>
                {(['low','medium','high'] as Priority[]).map(p=>(
                  <TouchableOpacity
                    key={p}
                    style={[sh.chip, priority===p&&{borderColor:priorityColor(p, theme),backgroundColor:priorityColor(p, theme)+'22'}]}
                    onPress={()=>setPriority(p)} activeOpacity={0.75}
                  >
                    <Text style={[sh.chipText, priority===p&&{color:priorityColor(p, theme)}]}>
                      {p.charAt(0).toUpperCase()+p.slice(1)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {cfg.showSchedTime && (
                <>
                  <View style={sh.schedTimeRow}>
                    <Text style={sh.sectionLabel}>Time <Text style={{color:theme.muted,fontWeight:'500'}}>(optional)</Text></Text>
                    <TouchableOpacity
                      style={[sh.chip, schedTimeOn && {borderColor:cfg.color,backgroundColor:cfg.color+'22'}]}
                      onPress={() => setSchedTimeOn(v => !v)}
                      activeOpacity={0.75}
                    >
                      <Text style={[sh.chipText, schedTimeOn && {color:cfg.color}]}>
                        {schedTimeOn ? `${pad2(schedHour)}:${pad2(schedMinute)}` : 'Add time'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                  {schedTimeOn && <TimePicker hour={schedHour} setHour={setSchedHour} minute={schedMinute} setMinute={setSchedMinute}/>}
                </>
              )}
              {cfg.showTime && <TimePicker hour={hour} setHour={setHour} minute={minute} setMinute={setMinute}/>}
              {cfg.showRecur && (
                <RecurrencePicker
                  recurType={recurType} setRecurType={setRecurType}
                  recurInterval={recurInterval} setRecurInterval={setRecurInterval}
                  recurDays={recurDays} setRecurDays={setRecurDays}
                />
              )}

              {/* Reminder */}
              <Text style={sh.sectionLabel}>Reminder</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:16}} contentContainerStyle={{gap:8,paddingRight:8}}>
                {REMINDER_OPTIONS.map(opt=>(
                  <TouchableOpacity
                    key={String(opt.value)}
                    style={[sh.chip, reminderOffset===opt.value && {borderColor:theme.accent,backgroundColor:theme.accent+'22'}]}
                    onPress={()=>setReminderOffset(opt.value)}
                    activeOpacity={0.75}
                  >
                    <Text style={[sh.chipText, reminderOffset===opt.value && {color:theme.accent}]}>{opt.label}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {/* Device calendar toggle — only shown when sync is enabled */}
              {devSyncAvail && !isEdit && (
                <TouchableOpacity
                  style={[sh.chip, syncToDevice && sh.chipActive, { marginBottom: 14, flexDirection: 'row', justifyContent: 'center', gap: 6 }]}
                  onPress={() => setSyncToDevice(v => !v)}
                  activeOpacity={0.7}
                >
                  <Text style={[sh.chipText, syncToDevice && sh.chipTextActive]}>Add to device calendar</Text>
                </TouchableOpacity>
              )}

              {/* Save */}
              <TouchableOpacity
                style={[sh.saveBtn,{backgroundColor:cfg.color},!title.trim()&&sh.saveBtnOff]}
                onPress={handleSave} disabled={!title.trim()||saving} activeOpacity={0.85}
              >
                <Text style={sh.saveBtnText}>{saving?'Saving…':isEdit?'Save changes':`Add ${cfg.label}`}</Text>
              </TouchableOpacity>

              {/* Delete */}
              {isEdit && (
                confirming?(
                  <View style={sh.confirmRow}>
                    <Text style={sh.confirmText}>Delete this item?</Text>
                    <TouchableOpacity onPress={onDelete} style={sh.confirmYes} activeOpacity={0.8}>
                      <Text style={sh.confirmYesText}>Delete</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={()=>setConfirming(false)} style={sh.confirmNo} activeOpacity={0.8}>
                      <Text style={sh.confirmNoText}>Cancel</Text>
                    </TouchableOpacity>
                  </View>
                ):(
                  <TouchableOpacity onPress={()=>setConfirming(true)} style={sh.deleteBtn} activeOpacity={0.7}>
                    <Text style={sh.deleteBtnText}>Delete</Text>
                  </TouchableOpacity>
                )
              )}
              <View style={{height:20}}/>
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── Selected day panel (shown inline below MonthGrid in calendar mode) ────────
function SelectedDayPanel({ dateKey, todos, workouts, cardios, sharedItems, habits, deviceEvents, plannedSession, currentUserId, todayKey, onAdd, onEdit, onToggleShared, onQuickComplete, onPrevDay, onNextDay }: {
  dateKey: string;
  todos: any[];
  workouts: any[];
  cardios: any[];
  sharedItems: any[];
  habits: any[];
  deviceEvents: any[];
  plannedSession: { label: string; focus?: string; exerciseCount: number; weekday: number } | null;
  currentUserId: string | null;
  todayKey: string;
  onAdd: (mode: AddMode) => void;
  onEdit: (todo: any) => void;
  onToggleShared: (item: any) => void;
  onQuickComplete: (todo: any, dk: string) => void;
  onPrevDay: () => void;
  onNextDay: () => void;
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const isToday = dateKey === todayKey;

  const dateLabel = (() => {
    try {
      const d = new Date(dateKey + 'T00:00:00');
      return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    } catch { return dateKey; }
  })();

  const dayTodos = getTodosForDate(todos, dateKey, { includeDone: true });
  const doneTodos = dayTodos.filter((t: any) => isTodoDoneOnDate(t, dateKey)).length;
  const totalDoneable = dayTodos.length;
  const pct = totalDoneable > 0 ? Math.round(doneTodos / totalDoneable * 100) : 0;
  const progressColor = pct >= 100 ? GREEN : pct >= 50 ? theme.accent : theme.muted;
  const totalItems = todos.length + workouts.length + cardios.length + sharedItems.length + deviceEvents.length;
  const habitsDone = (habits || []).filter((h: any) => isDoneOnDate(h, dateKey)).length;
  const dayFocus = (() => {
    if (plannedSession && workouts.length === 0) {
      return {
        label: 'Train',
        text: `Planned: ${plannedSession.label}${plannedSession.exerciseCount ? ` · ${plannedSession.exerciseCount} exercises` : ''}${plannedSession.focus ? ` · ${plannedSession.focus}` : ''}.`,
      };
    }
    if (isToday && totalDoneable > 0 && pct < 50) {
      return { label: 'Focus', text: `Finish ${totalDoneable - doneTodos} open task${totalDoneable - doneTodos === 1 ? '' : 's'} first.` };
    }
    if (workouts.length === 0 && isToday) {
      return { label: 'Train', text: 'No workout logged — open Workout if today is a training day.' };
    }
    if (workouts.length > 0 && cardios.length === 0 && isToday) {
      return { label: 'Recover', text: 'Strength done. Optional easy walk or mobility still helps.' };
    }
    if (pct >= 100 && workouts.length > 0) {
      return { label: 'Strong day', text: 'Tasks complete and training logged. Keep nutrition on track.' };
    }
    if (totalItems === 0 && !plannedSession) {
      return { label: 'Plan', text: 'Add a task, alarm, or training block so the day has a spine.' };
    }
    return {
      label: 'Balance',
      text: `${plannedSession ? `Plan: ${plannedSession.label} · ` : ''}${workouts.length} logged · ${cardios.length} cardio · ${doneTodos}/${totalDoneable || 0} tasks · ${habitsDone} habit${habitsDone === 1 ? '' : 's'}`,
    };
  })();

  const sp = useMemo(() => StyleSheet.create({
    wrap:         { backgroundColor: theme.card, borderBottomWidth: 1, borderBottomColor: theme.border },
    dayHeader:    { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingTop: 14, paddingBottom: 10, gap: 4 },
    navArrow:     { width: 36, height: 36, borderRadius: 18, backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, alignItems: 'center', justifyContent: 'center' },
    navArrowText: { color: theme.text, fontSize: 20, fontWeight: '700', lineHeight: 24 },
    dayCenter:    { flex: 1, alignItems: 'center' },
    dayLabel:     { color: theme.text, fontSize: 15, fontWeight: '900', textAlign: 'center' },
    todayTag:     { color: theme.accent, fontSize: 11, fontWeight: '800', marginTop: 1 },
    countBadge:   { backgroundColor: theme.cardInner, borderWidth: 1, borderColor: theme.border, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
    countText:    { color: theme.muted, fontSize: 11, fontWeight: '700' },
    progressWrap: { paddingHorizontal: 16, paddingBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
    progressBar:  { flex: 1, height: 3, borderRadius: 2, backgroundColor: theme.border },
    focusCard:    { marginHorizontal: 14, marginBottom: 10, borderRadius: 12, borderWidth: 1, borderColor: theme.accent + '33', backgroundColor: theme.accent + '10', paddingHorizontal: 12, paddingVertical: 10 },
    focusKicker:  { color: theme.accent, fontSize: 10, fontWeight: '900', letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 3 },
    focusText:    { color: theme.text, fontSize: 13, fontWeight: '700', lineHeight: 18 },
    plannedCard:  { marginHorizontal: 14, marginBottom: 10, borderRadius: 12, borderWidth: 1, borderColor: AMBER + '55', backgroundColor: AMBER + '12', paddingHorizontal: 12, paddingVertical: 10 },
    plannedKicker:{ color: AMBER, fontSize: 10, fontWeight: '900', letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 3 },
    plannedTitle: { color: theme.text, fontSize: 15, fontWeight: '900', marginBottom: 2 },
    plannedSub:   { color: theme.muted, fontSize: 12, fontWeight: '700' },
    plannedBtn:   { marginTop: 8, alignSelf: 'flex-start', backgroundColor: AMBER, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
    plannedBtnText:{ color: '#000', fontSize: 12, fontWeight: '900' },
    quickRow:     { flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingBottom: 10 },
    quickChip:    { flex: 1, borderRadius: 10, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.cardInner, paddingVertical: 8, alignItems: 'center' },
    quickChipText:{ color: theme.muted, fontSize: 11, fontWeight: '800' },
    events:       { paddingHorizontal: 14, paddingBottom: 4 },
    emptyText:    { color: theme.muted, fontSize: 13, fontStyle: 'italic', textAlign: 'center', paddingVertical: 16 },
    addRow:       { flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingBottom: 14, paddingTop: 8 },
    addBtn:       { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, backgroundColor: theme.cardInner, borderWidth: 1, borderRadius: 12, paddingVertical: 10 },
    addBtnText:   { fontSize: 12, fontWeight: '800' },
    habitsWrap:   { paddingHorizontal: 14, paddingBottom: 14, gap: 6 },
    habitsLabel:  { color: theme.muted, fontSize: 11, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.7, marginBottom: 4 },
    habitRow:     { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, borderWidth: 1, paddingVertical: 8, paddingHorizontal: 10 },
    habitIcon:    { width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
    habitName:    { flex: 1, fontSize: 13, fontWeight: '700' },
    habitStreak:  { fontSize: 11, fontWeight: '700' },
    habitDoneBadge: { fontSize: 14, fontWeight: '900', color: GREEN },
  }), [theme]);

  return (
    <View style={sp.wrap}>
      <View style={sp.dayHeader}>
        <TouchableOpacity style={sp.navArrow} onPress={onPrevDay} activeOpacity={0.7}>
          <Text style={sp.navArrowText}>‹</Text>
        </TouchableOpacity>
        <View style={sp.dayCenter}>
          <Text style={sp.dayLabel}>{dateLabel}</Text>
          {isToday && <Text style={sp.todayTag}>Today</Text>}
        </View>
        <TouchableOpacity style={sp.navArrow} onPress={onNextDay} activeOpacity={0.7}>
          <Text style={sp.navArrowText}>›</Text>
        </TouchableOpacity>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 4 }}>
          {totalItems > 0 && (
            <View style={sp.countBadge}>
              <Text style={sp.countText}>{totalItems}</Text>
            </View>
          )}
        </View>
      </View>

      <View style={sp.focusCard}>
        <Text style={sp.focusKicker}>Day focus · {dayFocus.label}</Text>
        <Text style={sp.focusText}>{dayFocus.text}</Text>
      </View>

      {!!plannedSession && (
        <View style={sp.plannedCard}>
          <Text style={sp.plannedKicker}>
            {workouts.length > 0 ? 'Planned · logged' : 'Planned workout'}
          </Text>
          <Text style={sp.plannedTitle}>{plannedSession.label}</Text>
          <Text style={sp.plannedSub}>
            {[
              plannedSession.exerciseCount ? `${plannedSession.exerciseCount} exercises` : null,
              plannedSession.focus || null,
              workouts.length > 0 ? '✓ session logged' : 'Not logged yet',
            ].filter(Boolean).join(' · ')}
          </Text>
          {workouts.length === 0 ? (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              <TouchableOpacity
                style={[sp.plannedBtn, { flex: 1, marginTop: 0 }]}
                onPress={() => {
                  router.push({
                    pathname: '/(tabs)/workout',
                    params: {
                      stagePlan: '1',
                      openActive: '1',
                      dateKey,
                      t: String(Date.now()),
                    },
                  });
                }}
                activeOpacity={0.85}
              >
                <Text style={sp.plannedBtnText}>▶ Start</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[sp.plannedBtn, {
                  flex: 1,
                  marginTop: 0,
                  backgroundColor: theme.cardInner,
                  borderWidth: 1,
                  borderColor: theme.accent + '66',
                }]}
                onPress={() => {
                  // Stage planned session then open Live Coach for hands-free logging
                  router.push({
                    pathname: '/(tabs)/workout',
                    params: {
                      stagePlan: '1',
                      openLiveCoach: '1',
                      dateKey,
                      t: String(Date.now()),
                    },
                  });
                }}
                activeOpacity={0.85}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <KIcon name="mic-outline" size={15} color={theme.accent} />
                  <Text style={[sp.plannedBtnText, { color: theme.accent }]}>Live Coach</Text>
                </View>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              <TouchableOpacity
                style={[sp.plannedBtn, {
                  flex: 1,
                  marginTop: 0,
                  backgroundColor: theme.cardInner,
                  borderWidth: 1,
                  borderColor: AMBER + '66',
                }]}
                onPress={() => router.push('/(tabs)/workout')}
                activeOpacity={0.85}
              >
                <Text style={[sp.plannedBtnText, { color: AMBER }]}>Workout tab</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[sp.plannedBtn, {
                  flex: 1,
                  marginTop: 0,
                  backgroundColor: theme.cardInner,
                  borderWidth: 1,
                  borderColor: theme.accent + '66',
                }]}
                onPress={() => {
                  // Re-stage planned session so Live Coach always has a session
                  // (logged day may not still have an active workout staged).
                  router.push({
                    pathname: '/(tabs)/workout',
                    params: {
                      stagePlan: '1',
                      openLiveCoach: '1',
                      dateKey,
                      t: String(Date.now()),
                    },
                  });
                }}
                activeOpacity={0.85}
              >
                <Text style={[sp.plannedBtnText, { color: theme.accent }]}>Live Coach</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      )}

      {isToday && (
        <View style={sp.quickRow}>
          <TouchableOpacity style={sp.quickChip} onPress={() => router.push('/(tabs)/workout')} activeOpacity={0.8}>
            <Text style={sp.quickChipText}>Workout</Text>
          </TouchableOpacity>
          <TouchableOpacity style={sp.quickChip} onPress={() => router.push('/(tabs)/nutrition')} activeOpacity={0.8}>
            <Text style={sp.quickChipText}>Nutrition</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={sp.quickChip}
            onPress={() =>
              router.push({
                pathname: '/(tabs)/workout',
                params: {
                  stagePlan: '1',
                  openLiveCoach: '1',
                  t: String(Date.now()),
                },
              })
            }
            activeOpacity={0.8}
          >
            <Text style={sp.quickChipText}>Live Coach</Text>
          </TouchableOpacity>
        </View>
      )}

      {totalDoneable > 0 && (
        <View style={sp.progressWrap}>
          <View style={sp.progressBar}>
            <View style={{ width: `${pct}%` as any, height: '100%', backgroundColor: progressColor, borderRadius: 2 }} />
          </View>
          <Text style={{ color: progressColor, fontSize: 11, fontWeight: '800' }}>{doneTodos}/{totalDoneable} done</Text>
        </View>
      )}

      <View style={sp.events}>
        {totalItems === 0 ? (
          <Text style={sp.emptyText}>Nothing planned — add something below</Text>
        ) : (
          <>
            {[...todos].sort((a, b) => {
              const ta = a.reminderTime || a.schedTime || '99:99';
              const tb = b.reminderTime || b.schedTime || '99:99';
              return ta.localeCompare(tb);
            }).map(todo => {
              const done = isTodoDoneOnDate(todo, dateKey);
              const isAlarm = todo.itemType === 'alarm' || !!todo.reminderTime;
              const timeLabel = todo.reminderTime || todo.schedTime || null;
              const itemColor = done ? theme.muted : isAlarm ? AMBER : theme.accent;
              const subText = null;
              return (
                <EventCard
                  key={todo.id}
                  icon={isAlarm ? '🔔' : '📋'}
                  color={itemColor}
                  title={todo.title}
                  time={fmt12(timeLabel)}
                  sub={subText}
                  done={done}
                  onPress={() => onEdit(todo)}
                  onToggleDone={() => onQuickComplete(todo, dateKey)}
                />
              );
            })}
            {workouts.map((w: any) => {
              const dur = w.startedAt && w.finishedAt ? fmtDur((new Date(w.finishedAt).getTime()-new Date(w.startedAt).getTime())/1000) : null;
              return <EventCard key={w.id} icon="🏋" color={AMBER} title={w?.session?.label || w?.title || 'Workout'} badge={dur} onPress={() => router.push('/(tabs)/workout')} />;
            })}
            {cardios.map((c: any) => {
              const label = ACTIVITY_LABELS[c.activityId] || 'Cardio';
              const dur = fmtDur(c.durationS);
              const dist = fmtDist(c.distanceM);
              const sub = [dist, c.calories > 0 ? `${Math.round(c.calories)} kcal` : null].filter(Boolean).join(' · ');
              return <EventCard key={c.id || c.startedAt} icon="🏃" color={CYAN} title={label} sub={sub || null} badge={dur} />;
            })}
            {sharedItems.map((s: any) => {
              const done = Array.isArray(s.done_by) && currentUserId ? s.done_by.includes(currentUserId) : false;
              const isAlarm = s.item_type === 'alarm';
              const itemColor = done ? theme.muted : isAlarm ? AMBER : PURPLE;
              return (
                <EventCard
                  key={s.id}
                  icon={isAlarm ? '🔔' : '📋'}
                  color={itemColor}
                  title={s.title}
                  time={fmt12(s.sched_time || null)}
                  sub="Shared with you"
                  done={done}
                  onPress={() => onToggleShared(s)}
                  onToggleDone={() => onToggleShared(s)}
                />
              );
            })}
            {deviceEvents.map((e: any) => {
              const calColor = e.calendar?.color || GCAL;
              const timeStr = (() => {
                try {
                  const d = new Date(e.startDate);
                  if (e.allDay) return null;
                  return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
                } catch { return null; }
              })();
              return (
                <EventCard
                  key={e.id}
                  icon="📅"
                  color={calColor}
                  title={e.title}
                  time={fmt12(timeStr)}
                  sub={e.calendar?.title || 'Device Calendar'}
                />
              );
            })}
          </>
        )}
      </View>

      <View style={sp.addRow}>
        {([
          { mode: 'item' as AddMode,  icon: '📋', label: 'Item',  color: theme.accent },
          { mode: 'alarm' as AddMode, icon: '🔔', label: 'Alarm', color: AMBER },
        ]).map(({ mode, icon, label, color }) => (
          <TouchableOpacity
            key={mode}
            style={[sp.addBtn, { borderColor: color + '55' }]}
            onPress={() => onAdd(mode)}
            activeOpacity={0.75}
          >
            <Text style={sp.addBtnText}>{icon}</Text>
            <Text style={[sp.addBtnText, { color }]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {habits.length > 0 && (
        <View style={sp.habitsWrap}>
          <Text style={sp.habitsLabel}>Habits</Text>
          {habits.map((h: any) => {
            const done = isDoneOnDate(h, dateKey);
            const streak = computeStreak(h);
            return (
              <View key={h.id} style={[sp.habitRow, { borderColor: done ? h.color + '55' : theme.border, backgroundColor: done ? h.color + '10' : theme.cardInner }]}>
                <View style={[sp.habitIcon, { backgroundColor: h.color + '22' }]}>
                  <Text style={{ fontSize: 14 }}>{h.icon}</Text>
                </View>
                <Text style={[sp.habitName, { color: done ? theme.muted : theme.text, textDecorationLine: done ? 'line-through' as const : 'none' }]} numberOfLines={1}>
                  {h.name}
                </Text>
                {streak > 0 && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    <KIcon name="flame-outline" size={12} color={h.color} />
                    <Text style={[sp.habitStreak, { color: h.color }]}>{streak}</Text>
                  </View>
                )}
                {done && <Text style={[sp.habitDoneBadge, { color: h.color }]}>✓</Text>}
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

// ── Speed-dial FAB ────────────────────────────────────────────────────────────
function SpeedDial({ open, onToggle, onSelect }: {
  open:boolean; onToggle:()=>void; onSelect:(m:AddMode)=>void;
}) {
  const { theme } = useTheme();
  const sd = useMemo(() => StyleSheet.create({
    backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor:'rgba(0,0,0,0.45)', zIndex:10 },
    wrap: { position:'absolute', bottom:28, right:20, alignItems:'flex-end', zIndex:20 },
    option: { flexDirection:'row', alignItems:'center', gap:12, marginBottom:14 },
    optionLabel: { fontSize:14, fontWeight:'800', textShadowColor:'rgba(0,0,0,0.5)', textShadowOffset:{width:0,height:1}, textShadowRadius:4 },
    optionBtn: { width:48, height:48, borderRadius:24, justifyContent:'center', alignItems:'center', shadowOpacity:0.45, shadowRadius:10, shadowOffset:{width:0,height:4}, elevation:8 },
    optionIcon: { fontSize:22 },
    fab: { width:62, height:62, borderRadius:31, backgroundColor:theme.accent, justifyContent:'center', alignItems:'center', shadowColor:theme.accent, shadowOpacity:0.65, shadowRadius:18, shadowOffset:{width:0,height:6}, elevation:12 },
    fabOpen: { backgroundColor:theme.cardInner },
    fabIcon: { color:'#fff', fontSize:32, fontWeight:'300', lineHeight:36, marginTop:-2 },
    fabIconOpen: { fontSize:22, fontWeight:'700', marginTop:0 },
  }), [theme]);
  const options: {mode:AddMode; icon:string; label:string; color:string}[] = [
    {mode:'alarm', icon:'🔔', label:'Alarm', color:AMBER},
    {mode:'item',  icon:'📋', label:'Item',  color:theme.accent},
  ];
  return (
    <>
      {open&&<Pressable style={sd.backdrop} onPress={onToggle}/>}
      <View style={sd.wrap}>
        {open && options.map(o=>(
          <TouchableOpacity key={o.mode} style={sd.option} onPress={()=>{ onToggle(); onSelect(o.mode); }} activeOpacity={0.85}>
            <Text style={[sd.optionLabel,{color:o.color}]}>{o.label}</Text>
            <View style={[sd.optionBtn,{backgroundColor:o.color, shadowColor:o.color}]}>
              <KIcon name={o.icon} size={22} color="#fff" />
            </View>
          </TouchableOpacity>
        ))}
        <TouchableOpacity style={[sd.fab, open&&sd.fabOpen]} onPress={onToggle} activeOpacity={0.85}>
          <Text style={[sd.fabIcon, open&&sd.fabIconOpen]}>{open?'✕':'+'}</Text>
        </TouchableOpacity>
      </View>
    </>
  );
}


// ── Main screen ───────────────────────────────────────────────────────────────
function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("Data load timed out")), ms)
    ),
  ]);
}

export default function Calendar() {
  const { theme } = useTheme();
  const router          = useRouter();
  const scrollRef       = useRef<ScrollView>(null);
  const dayRefs         = useRef<Record<string,number>>({});
  const bubbleListY     = useRef(0);
  const initialScrolled = useRef(false);

  const [loading,      setLoading]      = useState(true);
  const [allTodos,     setAllTodos]     = useState<any[]>([]);
  const [allWorkouts,  setAllWorkouts]  = useState<any[]>([]);
  const [allCardio,    setAllCardio]    = useState<any[]>([]);
  const [allHabits,    setAllHabits]    = useState<any[]>([]);
  const [sharedItems,   setSharedItems]   = useState<any[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string|null>(null);
  const [workoutPlan,  setWorkoutPlan]  = useState<any>(null);

  const todayKey = fmt(sod(new Date()));
  const [selectedKey,  setSelectedKey]  = useState(todayKey);
  const [gridYear,     setGridYear]     = useState(new Date().getFullYear());
  const [gridMonth,    setGridMonth]    = useState(new Date().getMonth());
  const [showCalendar, setShowCalendar] = useState(false);
  const [fabOpen,      setFabOpen]      = useState(false);
  const [addMode,      setAddMode]      = useState<AddMode|null>(null);
  const [addTarget,    setAddTarget]    = useState(todayKey);
  const [editItem,     setEditItem]     = useState<any|null>(null);

  // Device calendar sync
  const [deviceSync,       setDeviceSync]       = useState(false);
  const [deviceEvents,     setDeviceEvents]     = useState<any[]>([]);
  const [deviceCals,       setDeviceCals]       = useState<any[]>([]);
  const [selectedCalIds,   setSelectedCalIds]   = useState<string[] | null>(null);
  const [calPickerVisible, setCalPickerVisible] = useState(false);

  const days = useMemo(()=>{
    const today=sod(new Date()); const list:Date[]=[];
    for(let i=-DAYS_BEFORE;i<=DAYS_AFTER;i++) list.push(addDays(today,i));
    return list;
  },[]);

  const load = useCallback(async()=>{
    setLoading(true);
    try {
      const [todos,workouts,cardio,sharedWithMe,habits,plan]=await withDeadline(Promise.all([
        loadTodos(),loadWorkoutLog(),loadCardioLog(),
        loadSharedWithMePlannerItems().catch(()=>[]),
        loadHabits().catch(()=>[]),
        loadWorkoutPlan().catch(()=>null),
      ]),12000);
      // Re-arm recurring reminders, silence finished ones; reload if anything changed
      let todoList = todos;
      try {
        const changed = await syncTodoReminders(todos);
        if (changed) todoList = await loadTodos();
      } catch (e) { console.log('Reminder sync failed', e); }
      setAllTodos(todoList); setAllWorkouts(workouts); setAllCardio(cardio);
      setAllHabits(Array.isArray(habits) ? habits : []);
      setSharedItems(Array.isArray(sharedWithMe) ? sharedWithMe : []);
      setWorkoutPlan(plan);
    } catch(e){ console.log('Planner error',e); }
    finally { setLoading(false); }
  },[]);

  useEffect(()=>{ load(); },[load]);

  useEffect(()=>{
    getCurrentUserId().then(id=>setCurrentUserId(id)).catch(()=>{});
  },[]);

  // Restore device sync preference on mount
  useEffect(() => {
    getDeviceSyncEnabled().then(on => setDeviceSync(on));
    getSavedCalendarIds().then(ids => setSelectedCalIds(ids));
  }, []);

  const loadDeviceEvents = useCallback(async () => {
    if (!deviceSync) { setDeviceEvents([]); return; }
    try {
      const today = new Date();
      const start = new Date(today); start.setDate(start.getDate() - DAYS_BEFORE);
      const end   = new Date(today); end.setDate(end.getDate() + DAYS_AFTER);
      const events = await fetchDeviceEvents(start, end);
      setDeviceEvents(Array.isArray(events) ? events : []);
    } catch { setDeviceEvents([]); }
  }, [deviceSync]);

  useEffect(() => { loadDeviceEvents(); }, [loadDeviceEvents]);

  const handleToggleDeviceSync = useCallback(async () => {
    if (deviceSync) {
      await setDeviceSyncEnabled(false);
      setDeviceSync(false);
      setDeviceEvents([]);
    } else {
      const granted = await requestCalendarPermission();
      if (!granted) {
        Alert.alert('Permission needed', 'Allow calendar access in your device settings to sync events.');
        return;
      }
      const cals = await getDeviceCalendars();
      setDeviceCals(cals);
      await setDeviceSyncEnabled(true);
      setDeviceSync(true);
      setCalPickerVisible(true);
    }
  }, [deviceSync]);

  const handleToggleShared = useCallback(async(item:any)=>{
    try {
      await toggleSharedPlannerItemDone(item.id, item.done_by || []);
      await load();
    } catch {}
  },[load]);

  useEffect(()=>{
    if (loading) return;
    if (showCalendar) {
      requestAnimationFrame(() => { scrollRef.current?.scrollTo({ y: 0, animated: false }); });
      initialScrolled.current = true;
      return;
    }
    if (initialScrolled.current) return;
    initialScrolled.current = true;
    setTimeout(()=>{
      const y=Math.max(0,bubbleListY.current+(dayRefs.current[todayKey]??0)-8);
      scrollRef.current?.scrollTo({y,animated:false});
    },250);
  },[loading, showCalendar, todayKey]);

  useEffect(() => {
    if (!showCalendar) return;
    requestAnimationFrame(() => { scrollRef.current?.scrollTo({ y: 0, animated: true }); });
  }, [showCalendar]);

  // Pre-built lookup maps — O(n) once, then O(1) per day instead of O(n) per day
  const todosByDk = useMemo(()=>{
    const map = new Map<string,any[]>();
    allTodos.forEach((t:any)=>{ const dk=t.dateKey||''; if(!map.has(dk)) map.set(dk,[]); map.get(dk)!.push(t); });
    return map;
  },[allTodos]);

  const workoutsByDk = useMemo(()=>{
    const map = new Map<string,any[]>();
    allWorkouts.forEach((w:any)=>{ const dk=w?.dateKey||(w?.startedAt?toDateKey(new Date(w.startedAt)):null)||''; if(!dk) return; if(!map.has(dk)) map.set(dk,[]); map.get(dk)!.push(w); });
    return map;
  },[allWorkouts]);

  const cardioByDk = useMemo(()=>{
    const map = new Map<string,any[]>();
    allCardio.forEach((c:any)=>{ if(!c?.startedAt) return; try { const dk=toDateKey(new Date(c.startedAt)); if(!dk) return; if(!map.has(dk)) map.set(dk,[]); map.get(dk)!.push(c); } catch {} });
    return map;
  },[allCardio]);

  const sharedByDk = useMemo(()=>{
    const map = new Map<string,any[]>();
    sharedItems.forEach((s:any)=>{
      const dk = s.date_key;
      if (!dk) return;
      if (!map.has(dk)) map.set(dk,[]);
      map.get(dk)!.push(s);
    });
    return map;
  },[sharedItems]);

  const deviceByDk = useMemo(()=>{
    const map = new Map<string,any[]>();
    deviceEvents.forEach((e:any)=>{
      try {
        const dk = fmt(sod(new Date(e.startDate)));
        if (!map.has(dk)) map.set(dk,[]);
        map.get(dk)!.push(e);
      } catch {}
    });
    return map;
  },[deviceEvents]);

  // Map weekday (0=Sun) -> planned session summary from workout program
  const plannedByWeekday = useMemo(() => {
    const map = new Map<number, { label: string; focus?: string; exerciseCount: number; weekday: number }>();
    const sessions = Array.isArray(workoutPlan?.sessions) ? workoutPlan.sessions : [];
    sessions.forEach((s: any) => {
      const wd = Number(s?.weekday);
      if (!Number.isFinite(wd) || wd < 0 || wd > 6) return;
      map.set(wd, {
        label: String(s?.label || s?.title || 'Workout'),
        focus: s?.focus ? String(s.focus) : undefined,
        exerciseCount: Array.isArray(s?.exercises) ? s.exercises.length : 0,
        weekday: wd,
      });
    });
    return map;
  }, [workoutPlan]);

  const getPlannedForDateKey = useCallback((dk: string) => {
    try {
      const d = new Date(dk + 'T00:00:00');
      if (!Number.isFinite(d.getTime())) return null;
      return plannedByWeekday.get(d.getDay()) || null;
    } catch {
      return null;
    }
  }, [plannedByWeekday]);

  const markedDates = useMemo(()=>{
    const m:Record<string,DayMark>={};
    days.forEach(day => {
      const dk = fmt(day);
      const todosForDk   = todosByDk.get(dk)   || [];
      const workoutsForDk = workoutsByDk.get(dk) || [];
      const cardiosForDk  = cardioByDk.get(dk)   || [];
      const sharedForDk   = sharedByDk.get(dk)   || [];
      const deviceForDk   = deviceByDk.get(dk)   || [];
      const planned = plannedByWeekday.get(day.getDay()) || null;
      const plannedCount = planned && workoutsForDk.length === 0 ? 1 : 0;
      const total = todosForDk.length + workoutsForDk.length + cardiosForDk.length + sharedForDk.length + deviceForDk.length + plannedCount;
      if (total > 0) {
        const todoPreview = todosForDk.map((todo:any) => ({
          label: (todo.reminderTime||todo.schedTime) ? `${todo.reminderTime||todo.schedTime} ${todo.title}` : todo.title,
          shortLabel: (todo.reminderTime||todo.schedTime) ? `${todo.reminderTime||todo.schedTime} ${todo.title}` : todo.title,
          color: todo.reminderTime ? PURPLE : (todo.recurrence?.type && todo.recurrence.type !== 'none' ? PINK : theme.accent),
          sortKey: todo.reminderTime || (todo.recurrence?.type && todo.recurrence.type !== 'none' ? '99:40' : '99:50'),
        }));
        const workoutPreview = workoutsForDk.map((w:any) => ({ label: w?.session?.label||w?.title||'Workout', shortLabel: w?.session?.label||w?.title||'Workout', color:AMBER, sortKey:'99:10' }));
        const plannedPreview = planned && workoutsForDk.length === 0
          ? [{ label: `Plan: ${planned.label}`, shortLabel: planned.label, color: AMBER, sortKey: '99:08' }]
          : [];
        const cardioPreview  = cardiosForDk.map((c:any) => ({ label:ACTIVITY_LABELS[c.activityId]||'Cardio', shortLabel:ACTIVITY_LABELS[c.activityId]||'Cardio', color:CYAN, sortKey:'99:20' }));
        const sharedPreview  = sharedForDk.map((s:any) => ({ label:s.title, shortLabel:s.title, color:PURPLE, sortKey:'99:30' }));
        const devicePreview  = deviceForDk.map((e:any) => ({ label:e.title, shortLabel:e.title, color:e.calendar?.color||GCAL, sortKey:'99:05' }));
        m[dk] = {
          total, todo:todosForDk.length, workout:workoutsForDk.length + plannedCount, cardio:cardiosForDk.length, device:deviceForDk.length,
          previews:[...devicePreview,...todoPreview,...plannedPreview,...workoutPreview,...cardioPreview,...sharedPreview]
            .sort((a:any,b:any)=>String(a.sortKey||'99:99').localeCompare(String(b.sortKey||'99:99'))),
        };
      }
    });
    return m;
  },[todosByDk,workoutsByDk,cardioByDk,sharedByDk,deviceByDk,days,theme.accent,plannedByWeekday]);

  const scrollToDay = useCallback((dk:string)=>{
    setTimeout(()=>{
      const y=Math.max(0,bubbleListY.current+(dayRefs.current[dk]??0)-8);
      scrollRef.current?.scrollTo({y,animated:true});
    },80);
  },[]);

  const goToToday = useCallback(()=>{
    setSelectedKey(todayKey);
    setGridYear(new Date().getFullYear());
    setGridMonth(new Date().getMonth());
    if (!showCalendar) { scrollToDay(todayKey); }
  },[todayKey, showCalendar, scrollToDay]);

  const handleSelectDay = useCallback((date:Date)=>{
    const dk=fmt(date);
    setSelectedKey(dk);
    setGridYear(date.getFullYear());
    setGridMonth(date.getMonth());
    if (!showCalendar) { scrollToDay(dk); }
    // In calendar mode: just update selection, stay in calendar view
  },[scrollToDay, showCalendar]);

  const prevMonth = useCallback(()=>setGridMonth(m=>{ if(m===0){setGridYear(y=>y-1);return 11;} return m-1; }),[]);
  const nextMonth = useCallback(()=>setGridMonth(m=>{ if(m===11){setGridYear(y=>y+1);return 0;} return m+1; }),[]);

  const goToPrevDay = useCallback(() => {
    const d = new Date(selectedKey + 'T00:00:00');
    d.setDate(d.getDate() - 1);
    const dk = fmt(sod(d));
    setSelectedKey(dk);
    setGridYear(d.getFullYear());
    setGridMonth(d.getMonth());
  }, [selectedKey]);

  const goToNextDay = useCallback(() => {
    const d = new Date(selectedKey + 'T00:00:00');
    d.setDate(d.getDate() + 1);
    const dk = fmt(sod(d));
    setSelectedKey(dk);
    setGridYear(d.getFullYear());
    setGridMonth(d.getMonth());
  }, [selectedKey]);

  const openAdd = useCallback((dk:string, mode:AddMode)=>{
    setEditItem(null); setAddTarget(dk); setAddMode(mode);
  },[]);

  const openEdit = useCallback((todo:any, dk:string)=>{
    setAddTarget(dk); setAddMode(null); setEditItem(todo);
  },[]);

  const handleSave = useCallback(async({ title, priority, reminderTime, schedTime, recurrence, dateKey: itemDateKey, reminderOffset, itemType, syncToDevice }:any)=>{
    const savedTarget = itemDateKey || addTarget;
    await cancelReminderNotif(editItem?.notifId);
    let notifId: string | null = null;
    const recurring = !!recurrence && recurrence.type && recurrence.type !== 'none';
    if (reminderOffset != null) {
      notifId = await scheduleReminderNotif(title, savedTarget, reminderTime || schedTime || null, reminderOffset);
      if (notifId === null && !recurring) {
        Alert.alert('Reminder not set', 'The reminder time is in the past — the item was saved but no notification will fire.');
      }
    }
    // reminderOffset + notifForKey let the planner re-arm recurring reminders for each new occurrence
    const reminderFields = { reminderOffset: reminderOffset ?? null, notifForKey: notifId ? savedTarget : null };
    let savedId: string;
    if (editItem) {
      savedId = editItem.id;
      await updateTodo(editItem.id, { title, priority, itemType, reminderTime, schedTime: schedTime ?? null, recurrence, dateKey: savedTarget, notifId, ...reminderFields });
      setEditItem(null);
    } else {
      savedId = makeTodoId();
      await addTodo({ id: savedId, title, priority, itemType, dateKey:savedTarget as any, reminderTime, schedTime: schedTime ?? null, recurrence, notifId: (notifId ?? null) as any, ...reminderFields } as any);
      setAddMode(null);
    }
    if (syncToDevice) {
      try {
        const [yr, mo, dy] = savedTarget.split('-').map(Number);
        let startDate: Date;
        if (reminderTime) {
          const [h, m] = reminderTime.split(':').map(Number);
          startDate = new Date(yr, mo - 1, dy, h, m, 0);
        } else if (schedTime) {
          const [h, m] = schedTime.split(':').map(Number);
          startDate = new Date(yr, mo - 1, dy, h, m, 0);
        } else {
          startDate = new Date(yr, mo - 1, dy, 9, 0, 0);
        }
        await createDeviceEvent(title, startDate, '');
      } catch {}
    }
    setSelectedKey(savedTarget);
    await load();
    setTimeout(()=>{ const y=Math.max(0,bubbleListY.current+(dayRefs.current[savedTarget]??0)-8); scrollRef.current?.scrollTo({y,animated:true}); },150);
  },[addTarget, editItem, load]);

  const handleDelete = useCallback(async()=>{
    if (!editItem) return;
    const savedTarget = addTarget;
    await cancelReminderNotif(editItem?.notifId);
    await deleteTodo(editItem.id);
    setEditItem(null);
    await load();
    setTimeout(()=>{ const y=Math.max(0,bubbleListY.current+(dayRefs.current[savedTarget]??0)-8); scrollRef.current?.scrollTo({y,animated:true}); },150);
  },[editItem, addTarget, load]);

  const handleEditToggleDone = useCallback(async()=>{
    if (!editItem) return;
    await toggleTodoDone(editItem.id, addTarget as any);
    await syncTodoReminders().catch(()=>0);
    const updated = await loadTodos();
    setAllTodos(updated);
    setEditItem(updated.find((t:any)=>t.id===editItem.id) ?? null);
  },[editItem, addTarget]);

  const handleQuickComplete = useCallback(async(todo: any, dk: string)=>{
    await toggleTodoDone(todo.id, dk as any);
    await syncTodoReminders().catch(()=>0);
    const updated = await loadTodos();
    setAllTodos(updated);
  },[]);

  // One-off items left undone on past days. Missed occurrences of recurring items
  // aren't "overdue" — they'd pile up forever — so they're not counted.
  const overdueCount = useMemo(() => getOverdueTodos(allTodos, todayKey).length, [allTodos, todayKey]);

  const handleRollOverdue = useCallback(async () => {
    const { moved } = await rollOverdueToToday(todayKey);
    if (moved) {
      await syncTodoReminders().catch(() => 0);
      setSelectedKey(todayKey);
      await load();
    }
  }, [todayKey, load]);

  const handleOverdueBannerPress = useCallback(() => {
    const today = sod(new Date());
    for (let i = -DAYS_BEFORE; i < 0; i++) {
      const d = addDays(today, i);
      const dk = fmt(d);
      const hasPending = (todosByDk.get(dk) || []).some((t: any) => !isRecurringTodo(t) && !isTodoDoneOnDate(t, dk));
      if (hasPending) {
        setSelectedKey(dk);
        scrollToDay(dk);
        return;
      }
    }
  }, [todosByDk, scrollToDay]);

  // Track month changes for separators
  let lastMonth = -1;

  const s = useMemo(() => StyleSheet.create({
    container:   { flex:1 },
    loadingWrap: { flex:1, justifyContent:'center', alignItems:'center' },
    header: {
      paddingTop:(Platform.OS==='android'?(StatusBar.currentHeight||0):44)+10,
      paddingHorizontal:18, paddingBottom:16,
      backgroundColor:theme.card, borderBottomWidth:1, borderBottomColor:theme.border,
      flexDirection:'row', alignItems:'center', justifyContent:'space-between',
    },
    headerMonthWrap: { alignItems:'flex-start' },
    headerMonthYear: { color:theme.muted, fontSize:11, fontWeight:'800', letterSpacing:1.5, textTransform:'uppercase', marginBottom:1 },
    headerMonthName: { color:theme.text, fontSize:26, fontWeight:'900', letterSpacing:-0.5 },
    screenTitle: { color:theme.text, fontSize:24, fontWeight:'900', letterSpacing:-0.3 },
    screenSub:   { color:theme.muted, fontSize:12, fontWeight:'600', marginTop:3 },
    calBtn:       { borderWidth:1.5, borderColor:theme.border, borderRadius:14, paddingHorizontal:14, paddingVertical:8 },
    calBtnOn:     { borderColor:theme.accent+'80', backgroundColor:theme.accent+'1A' },
    calBtnText:   { color:theme.muted, fontSize:12, fontWeight:'800' },
    calBtnTextOn: { color:theme.accent },
    todayChip:    { backgroundColor:theme.accentSoft, borderWidth:1, borderColor:theme.accent+'55', borderRadius:10, paddingHorizontal:10, paddingVertical:4 },
    todayChipText:{ color:theme.accent, fontSize:12, fontWeight:'800' },
    overdueBanner: { flexDirection:'row', alignItems:'center', justifyContent:'space-between', marginHorizontal:14, marginTop:12, marginBottom:0, borderRadius:16, backgroundColor:RED+'22', borderWidth:1, borderColor:RED+'55', paddingVertical:12, paddingHorizontal:16 },
    overdueText:   { color:RED, fontSize:13, fontWeight:'800' },
    overdueArrow:  { color:RED, fontSize:16, fontWeight:'800' },
    scroll: { flex:1 },
    calendarSection: { paddingTop:8 },
    legendRow: { flexDirection:'row', flexWrap:'wrap', gap:8, paddingHorizontal:14, paddingVertical:12 },
    legendChip: { flexDirection:'row', alignItems:'center', gap:6, paddingHorizontal:10, paddingVertical:6, borderRadius:999, backgroundColor:theme.cardInner, borderWidth:1, borderColor:theme.border },
    legendDot:  { width:8, height:8, borderRadius:999 },
    legendText: { color:theme.text, fontSize:11, fontWeight:'700' },
    bubbleList: { paddingHorizontal:14, paddingTop:8 },
    monthSep:     { flexDirection:'row', alignItems:'center', gap:10, marginTop:8, marginBottom:12 },
    monthSepLine: { flex:1, height:1, backgroundColor:theme.border },
    monthSepText: { color:theme.subtle, fontSize:11, fontWeight:'800', letterSpacing:0.5, textTransform:'uppercase' },
    bubble:      { backgroundColor:theme.card, borderRadius:20, borderWidth:1, borderColor:theme.border, marginBottom:10, overflow:'hidden' },
    bubbleToday: { borderColor:theme.accent, borderWidth:2, backgroundColor:theme.accentSoft },
    bubbleSel:   { borderColor:theme.accent+'80', borderWidth:1.5, backgroundColor:theme.accentSoft },
    todayStrip:  { height:4, backgroundColor:theme.accent, width:'100%', shadowColor:theme.accent, shadowOpacity:0.6, shadowRadius:4, shadowOffset:{width:0,height:0} },
    bubbleHeader: { flexDirection:'row', alignItems:'center', gap:12, paddingHorizontal:14, paddingTop:14, paddingBottom:11 },
    dayCircle:      { width:46, height:46, borderRadius:23, justifyContent:'center', alignItems:'center', backgroundColor:theme.cardInner },
    dayCircleToday: { backgroundColor:theme.accent, shadowColor:theme.accent, shadowOpacity:0.5, shadowRadius:8, shadowOffset:{width:0,height:2}, elevation:4 },
    dayCircleSel:   { backgroundColor:theme.accent+'44', borderWidth:1.5, borderColor:theme.accent },
    dayNum:         { color:theme.text, fontSize:20, fontWeight:'900' },
    dayNumActive:   { color:'#fff' },
    dayAbbr:        { color:theme.muted, fontSize:12, fontWeight:'800', letterSpacing:0.6 },
    todayTag:       { color:theme.accent, fontSize:10, fontWeight:'800', marginTop:2, letterSpacing:0.3 },
    itemCountBadge: { backgroundColor:theme.cardInner, borderWidth:1, borderColor:theme.border, borderRadius:999, paddingHorizontal:10, paddingVertical:4 },
    itemCountText:  { color:theme.subtle, fontSize:11, fontWeight:'700' },
    quickAddBar: { flexDirection:'row', gap:8, paddingHorizontal:14, paddingBottom:12 },
    quickAddBtn: { flex:1, flexDirection:'row', alignItems:'center', justifyContent:'center', gap:5, backgroundColor:theme.cardInner, borderWidth:1, borderRadius:12, paddingVertical:9 },
    quickAddIcon:{ fontSize:13 },
    quickAddText:{ fontSize:12, fontWeight:'800' },
    bubbleDivider: { height:1, backgroundColor:theme.border, marginHorizontal:14 },
    eventsWrap:    { padding:14, paddingTop:12 },
    emptyText:     { color:theme.muted, fontSize:12, fontStyle:'italic', paddingVertical:4 },

    // Share modal
    shareSheet:    { backgroundColor: theme.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: Platform.OS === 'ios' ? 36 : 24 },
    shareHandle:   { width: 40, height: 4, borderRadius: 2, backgroundColor: theme.border, alignSelf: 'center', marginBottom: 14 },
    shareTitle:    { fontSize: 18, fontWeight: '900', marginBottom: 2 },
    shareSub:      { fontSize: 13, marginBottom: 16 },
    shareEmpty:    { fontSize: 13, textAlign: 'center', paddingVertical: 20, lineHeight: 19 },
    shareContact:  { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, borderBottomWidth: 1 },
    shareAvatar:   { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
    shareAvatarText: { fontSize: 16, fontWeight: '900' },
    shareContactName:  { fontSize: 15, fontWeight: '800' },
    shareContactEmail: { fontSize: 12, marginTop: 1 },
  }), [theme]);

  return (
    <View style={[s.container, { backgroundColor: theme.bg }]}>
      <View style={s.header}>
        {showCalendar ? (
          <View style={s.headerMonthWrap}>
            <Text style={s.headerMonthYear}>{gridYear}</Text>
            <Text style={s.headerMonthName}>{new Date(gridYear, gridMonth, 1).toLocaleDateString(undefined, {month:'long'})}</Text>
          </View>
        ) : (
          <View style={{ flexDirection:'row', alignItems:'center', gap:10 }}>
            <View style={s.headerMonthWrap}>
              {/* Month and year of the day in view, so you always know where you are */}
              <Text style={s.headerMonthYear}>
                {(() => { const [y, m] = selectedKey.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }); })()}
              </Text>
              <Text style={s.screenTitle}>Planner</Text>
            </View>
            {selectedKey !== todayKey && (
              <TouchableOpacity style={s.todayChip} onPress={goToToday} activeOpacity={0.75}>
                <Text style={s.todayChipText}>Today</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {showCalendar && (
            <TouchableOpacity
              onPress={handleToggleDeviceSync}
              style={[s.calBtn, deviceSync && s.calBtnOn]}
              activeOpacity={0.75}
            >
              <KIcon name="sync-outline" size={16} color={deviceSync ? theme.accent : theme.muted} />
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={()=>router.push('/goals')} style={[s.calBtn, { flexDirection:'row', alignItems:'center', gap:6 }]} activeOpacity={0.75}>
            <KIcon name="flag-outline" size={15} color={theme.muted} />
            <Text style={s.calBtnText}>Goals</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={()=>setShowCalendar(v=>!v)} style={[s.calBtn, showCalendar&&s.calBtnOn]} activeOpacity={0.75}>
            <Text style={[s.calBtnText, showCalendar&&s.calBtnTextOn]}>{showCalendar ? 'List' : 'Calendar'}</Text>
          </TouchableOpacity>
        </View>
      </View>
      {!loading && overdueCount > 0 && !showCalendar && (
        <View style={s.overdueBanner}>
          <TouchableOpacity style={{ flex: 1 }} onPress={handleOverdueBannerPress} activeOpacity={0.78}>
            <View style={{ flexDirection:'row', alignItems:'center', gap:8 }}>
              <KIcon name="alert-circle-outline" size={16} color={RED} />
              <Text style={s.overdueText}>{overdueCount} overdue task{overdueCount !== 1 ? 's' : ''}</Text>
            </View>
          </TouchableOpacity>
          <TouchableOpacity onPress={handleRollOverdue} activeOpacity={0.78} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1, borderColor: RED + '77' }}>
            <Text style={[s.overdueText, { fontSize: 12 }]}>Move to today</Text>
          </TouchableOpacity>
        </View>
      )}

      {loading ? (
        <View style={s.loadingWrap}><ActivityIndicator color={theme.accent} size="large"/></View>
      ) : (
        <ScrollView ref={scrollRef} style={s.scroll} showsVerticalScrollIndicator={false}>
          {showCalendar && (
            <View style={s.calendarSection}>
              <MonthGrid
                year={gridYear} month={gridMonth}
                selectedKey={selectedKey} todayKey={todayKey}
                markedDates={markedDates}
                onSelect={handleSelectDay} onPrev={prevMonth} onNext={nextMonth}
              />
              <SelectedDayPanel
                dateKey={selectedKey}
                todos={todosByDk.get(selectedKey) || []}
                workouts={workoutsByDk.get(selectedKey) || []}
                cardios={cardioByDk.get(selectedKey) || []}
                sharedItems={sharedByDk.get(selectedKey) || []}
                deviceEvents={deviceByDk.get(selectedKey) || []}
                habits={allHabits}
                plannedSession={getPlannedForDateKey(selectedKey)}
                currentUserId={currentUserId}
                todayKey={todayKey}
                onAdd={(mode) => openAdd(selectedKey, mode)}
                onEdit={(todo) => openEdit(todo, selectedKey)}
                onToggleShared={handleToggleShared}
                onQuickComplete={handleQuickComplete}
                onPrevDay={goToPrevDay}
                onNextDay={goToNextDay}
              />
              <View style={s.legendRow}>
                {[
                  {color:theme.accent, label:'Task'},
                  {color:PURPLE,       label:'Alarm'},
                  {color:PINK,         label:'Todo'},
                  {color:AMBER,        label:'Workout'},
                  {color:CYAN,         label:'Cardio'},
                  ...(deviceSync ? [{color:GCAL, label:'Device Cal'}] : []),
                ].map(({color,label})=>(
                  <View key={label} style={s.legendChip}>
                    <View style={[s.legendDot,{backgroundColor:color}]}/>
                    <Text style={s.legendText}>{label}</Text>
                  </View>
                ))}
              </View>
            </View>
          )}

          <View style={s.bubbleList} onLayout={e=>{ bubbleListY.current=e.nativeEvent.layout.y; }}>
            {days.map(day=>{
              const dk=fmt(day), isToday=dk===todayKey, isPast=dk<todayKey, isSel=dk===selectedKey;
              const dayAbbr=day.toLocaleDateString(undefined,{weekday:'short'}).toUpperCase().slice(0,3);
              const dayNum=day.getDate();
              const dayMonth=day.getMonth();

              const todos=todosByDk.get(dk)||[];
              const workouts=workoutsByDk.get(dk)||[];
              const cardios=cardioByDk.get(dk)||[];
              const shared=sharedByDk.get(dk)||[];
              const device=deviceByDk.get(dk)||[];
              const totalItems=todos.length+workouts.length+cardios.length+shared.length+device.length;
              const hasContent=totalItems>0;

              if(isPast&&!hasContent) return null;

              const showMonthSep = dayMonth !== lastMonth;
              lastMonth = dayMonth;
              const monthLabel = day.toLocaleDateString(undefined,{month:'long',year:'numeric'});

              return (
                <View key={dk} onLayout={e=>{ dayRefs.current[dk]=e.nativeEvent.layout.y; }}>
                  {showMonthSep && (
                    <View style={s.monthSep}>
                      <View style={s.monthSepLine}/>
                      <Text style={s.monthSepText}>{monthLabel}</Text>
                      <View style={s.monthSepLine}/>
                    </View>
                  )}
                  <TouchableOpacity
                    activeOpacity={0.88}
                    onPress={()=>handleSelectDay(day)}
                    style={[s.bubble, isToday&&s.bubbleToday, isSel&&!isToday&&s.bubbleSel]}
                  >
                    {/* Today accent strip */}
                    {isToday && <View style={s.todayStrip}/>}

                    {/* Bubble header */}
                    <View style={s.bubbleHeader}>
                      <View style={[s.dayCircle, isToday&&s.dayCircleToday, isSel&&!isToday&&s.dayCircleSel]}>
                        <Text style={[s.dayNum, (isToday||isSel)&&s.dayNumActive]}>{dayNum}</Text>
                      </View>
                      <View style={{flex:1}}>
                        <Text style={[s.dayAbbr, isToday&&{color:theme.accent}]}>{dayAbbr}</Text>
                        {isToday&&<Text style={s.todayTag}>Today</Text>}
                      </View>
                      {totalItems > 0 && (
                        <View style={s.itemCountBadge}>
                          <Text style={s.itemCountText}>{totalItems} item{totalItems!==1?'s':''}</Text>
                        </View>
                      )}
                    </View>

                    <View style={s.bubbleDivider}/>

                    {isSel && hasContent && (() => {
                      const dayTodos = getTodosForDate(todos, dk, { includeDone: true });
                      const doneTodos = dayTodos.filter(t => isTodoDoneOnDate(t, dk)).length;
                      const totalDoneable = dayTodos.length;
                      if (totalDoneable < 1) return null;
                      const pct = Math.round(doneTodos / totalDoneable * 100);
                      const color = pct >= 100 ? GREEN : pct >= 50 ? theme.accent : theme.muted;
                      return (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10, paddingHorizontal: 2 }}>
                          <View style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: theme.border }}>
                            <View style={{ width: `${pct}%`, height: '100%', backgroundColor: color, borderRadius: 2 }} />
                          </View>
                          <Text style={{ color, fontSize: 11, fontWeight: '800' }}>{doneTodos}/{totalDoneable} done</Text>
                        </View>
                      );
                    })()}

                    <View style={s.eventsWrap}>
                      {!hasContent && (
                        <Text style={s.emptyText}>{isToday ? 'Wide open day — what will you make of it?' : 'Nothing planned — tap + to add something'}</Text>
                      )}
                      {[...todos].sort((a,b)=>{
                        const ta=a.reminderTime||a.schedTime||'99:99';
                        const tb=b.reminderTime||b.schedTime||'99:99';
                        return ta.localeCompare(tb);
                      }).map(todo=>{
                        const done=isTodoDoneOnDate(todo,dk);
                        const isAlarm=todo.itemType==='alarm'||!!todo.reminderTime;
                        const isRecur=todo.recurrence?.type&&todo.recurrence.type!=='none';
                        const timeLabel = todo.reminderTime || todo.schedTime || null;
                        const subParts=[isRecur?`Repeats ${todo.recurrence.type}`:null].filter(Boolean);
                        const itemColor=done?theme.muted:isAlarm?AMBER:theme.accent;
                        return (
                          <EventCard
                            key={todo.id}
                            icon={isAlarm?'🔔':'📋'}
                            color={itemColor}
                            title={todo.title}
                            time={fmt12(timeLabel)}
                            sub={subParts.length?subParts.join(' · '):null}
                            done={done}
                            onPress={()=>openEdit(todo,dk)}
                            onToggleDone={()=>handleQuickComplete(todo,dk)}
                          />
                        );
                      })}
                      {workouts.map(w=>{
                        const title=w?.session?.label||w?.title||'Workout';
                        let dur:string|null=null;
                        if(w.startedAt&&w.finishedAt) dur=fmtDur((new Date(w.finishedAt).getTime()-new Date(w.startedAt).getTime())/1000);
                        return <EventCard key={w.id} icon="🏋" color={AMBER} title={title} badge={dur} onPress={()=>router.push('/(tabs)/workout')}/>;
                      })}
                      {cardios.map((c:any)=>{
                        const label=ACTIVITY_LABELS[c.activityId]||'Cardio';
                        const dur=fmtDur(c.durationS), dist=fmtDist(c.distanceM);
                        const sub=[dist,c.calories>0?`${Math.round(c.calories)} kcal`:null].filter(Boolean).join(' · ');
                        return <EventCard key={c.id||c.startedAt} icon="🏃" color={CYAN} title={label} sub={sub||null} badge={dur}/>;
                      })}
                      {shared.map((s:any)=>{
                        const done=Array.isArray(s.done_by)&&currentUserId?s.done_by.includes(currentUserId):false;
                        return (
                          <EventCard
                            key={s.id}
                            icon={s.item_type==='alarm'?'🔔':'📋'}
                            color={done?theme.muted:PURPLE}
                            title={s.title}
                            time={fmt12(s.sched_time||null)}
                            sub="Shared with you"
                            done={done}
                            onPress={()=>handleToggleShared(s)}
                            onToggleDone={()=>handleToggleShared(s)}
                          />
                        );
                      })}
                      {device.map((e:any)=>{
                        const calColor = e.calendar?.color || GCAL;
                        const timeStr = (() => {
                          try {
                            if (e.allDay) return null;
                            const d = new Date(e.startDate);
                            return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
                          } catch { return null; }
                        })();
                        return (
                          <EventCard
                            key={e.id}
                            icon="📅"
                            color={calColor}
                            title={e.title}
                            time={fmt12(timeStr)}
                            sub={e.calendar?.title||'Device Calendar'}
                          />
                        );
                      })}
                    </View>
                  </TouchableOpacity>
                </View>
              );
            })}
            <View style={{height:120}}/>
          </View>
        </ScrollView>
      )}

      <SpeedDial
        open={fabOpen}
        onToggle={()=>setFabOpen(v=>!v)}
        onSelect={(mode)=>{ setFabOpen(false); openAdd(selectedKey,mode); }}
      />

      <ItemSheet
        visible={addMode !== null || editItem !== null}
        mode={addMode}
        editItem={editItem}
        initialDateKey={editItem?.dateKey || addTarget}
        todayKey={todayKey}
        onClose={()=>{ setAddMode(null); setEditItem(null); }}
        onSave={handleSave}
        onDelete={handleDelete}
        onToggleDone={handleEditToggleDone}
      />

      {/* Device calendar picker modal */}
      <Modal visible={calPickerVisible} transparent animationType="slide">
        <TouchableOpacity
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' }}
          activeOpacity={1}
          onPress={() => setCalPickerVisible(false)}
        />
        <View style={[s.shareSheet, { backgroundColor: theme.card }]}>
          <View style={s.shareHandle} />
          <Text style={[s.shareTitle, { color: theme.text }]}>Device calendars</Text>
          <Text style={[s.shareSub, { color: theme.muted }]}>Choose which calendars to show in Kirox</Text>
          {deviceCals.length === 0 ? (
            <Text style={[s.shareEmpty, { color: theme.muted }]}>No calendars found on this device.</Text>
          ) : (
            <ScrollView style={{ maxHeight: 320 }}>
              {deviceCals.map(cal => {
                const isOn = !selectedCalIds || selectedCalIds.includes(cal.id);
                return (
                  <TouchableOpacity
                    key={cal.id}
                    style={[s.shareContact, { borderBottomColor: theme.border }]}
                    onPress={async () => {
                      const allIds = deviceCals.map((c: any) => c.id);
                      const prevIds = selectedCalIds || allIds;
                      const newIds = isOn
                        ? prevIds.filter((id: string) => id !== cal.id)
                        : [...prevIds, cal.id];
                      const finalIds = newIds.length === allIds.length ? null : newIds;
                      setSelectedCalIds(finalIds);
                      await saveCalendarIds(finalIds);
                    }}
                    activeOpacity={0.75}
                  >
                    <View style={[s.legendDot, { backgroundColor: cal.color || GCAL, width: 14, height: 14, borderRadius: 7, flexShrink: 0 }]} />
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <Text style={[s.shareContactName, { color: theme.text }]}>{cal.title}</Text>
                      {cal.source?.name ? (
                        <Text style={[s.shareContactEmail, { color: theme.muted }]}>{cal.source.name}</Text>
                      ) : null}
                    </View>
                    <Text style={{ color: isOn ? theme.accent : theme.border, fontSize: 18, fontWeight: '900' }}>
                      {isOn ? '✓' : ''}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}
          <TouchableOpacity
            style={{ alignItems: 'center', paddingVertical: 16 }}
            onPress={() => { setCalPickerVisible(false); loadDeviceEvents(); }}
            activeOpacity={0.8}
          >
            <Text style={{ color: theme.accent, fontSize: 15, fontWeight: '800' }}>Done</Text>
          </TouchableOpacity>
        </View>
      </Modal>

    </View>
  );
}
