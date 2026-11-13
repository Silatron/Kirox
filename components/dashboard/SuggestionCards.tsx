import { useRouter } from 'expo-router';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { AppColors } from '../../constants/theme';

const { card: BG, text: TEXT, muted: MUTED, accent: ACCENT, border: BORDER, accentSoft: ACCENT_SOFT } = AppColors;

interface Suggestion {
  id: string;
  title: string;
  body: string;
  action: string;
  type: 'todo' | 'nutrition' | 'water' | 'workout' | 'clock' | 'messages' | 'planner';
}

interface SuggestionCardsProps {
  suggestions: Suggestion[];
  openTodoCount: number;
  nutritionEntries: number;
  waterMl: number;
  waterTargetMl: number;
  hasWorkoutToday: boolean;
  alarmCount: number;
  onAddWater?: (ml: number) => void;
}

export default function SuggestionCards({
  suggestions,
  openTodoCount,
  nutritionEntries,
  waterMl,
  waterTargetMl,
  hasWorkoutToday,
  alarmCount,
  onAddWater,
}: SuggestionCardsProps) {
  const router = useRouter();

  const handleSuggestionPress = (type: string) => {
    if (type === 'todo') router.push('/calendar');
    else if (type === 'nutrition' || type === 'water') router.push('/nutrition');
    else if (type === 'workout') router.push('/workout');
    else if (type === 'clock') router.push('/clock');
    else if (type === 'messages') router.push('/profile');
    else router.push('/calendar');
  };

  if (suggestions.length === 0) return null;

  return (
    <View style={styles.suggestionStack}>
      <Text style={styles.sectionTitle}>Suggestions</Text>
      {suggestions.map((suggestion) => (
        <TouchableOpacity
          key={suggestion.id}
          style={styles.suggestionCard}
          onPress={() => handleSuggestionPress(suggestion.type)}
          activeOpacity={0.92}
        >
          <Text style={styles.cardKicker}>SUGGESTION</Text>
          <Text style={styles.suggestionTitle}>{suggestion.title}</Text>
          <Text style={styles.suggestionBody}>{suggestion.body}</Text>
          {suggestion.type === 'water' && onAddWater ? (
            <View style={styles.waterRow}>
              {[250, 500, 750].map(ml => (
                <TouchableOpacity
                  key={ml}
                  style={styles.waterChip}
                  onPress={(e) => { e.stopPropagation?.(); onAddWater(ml); }}
                  activeOpacity={0.8}
                >
                  <Text style={styles.waterChipTxt}>+{ml}ml</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity style={styles.actionPill} onPress={() => handleSuggestionPress(suggestion.type)}>
                <Text style={styles.actionPillText}>{suggestion.action}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.actionPill}>
              <Text style={styles.actionPillText}>{suggestion.action}</Text>
            </View>
          )}
        </TouchableOpacity>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  suggestionStack: { gap: 12, marginBottom: 24 },
  sectionTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '900', marginBottom: 2 },
  suggestionCard: { backgroundColor: BG, borderRadius: 22, borderWidth: 1, borderColor: BORDER, padding: 14 },
  cardKicker: { color: ACCENT, fontSize: 11, fontWeight: '900', letterSpacing: 1, marginBottom: 8 },
  suggestionTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '900', marginBottom: 4 },
  suggestionBody: { color: MUTED, fontSize: 14, lineHeight: 20, marginBottom: 14 },
  actionPill: { alignSelf: 'flex-start', backgroundColor: ACCENT_SOFT, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: BORDER },
  actionPillText: { color: '#CDE3FF', fontSize: 13, fontWeight: '800' },
  waterRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  waterChip: { backgroundColor: '#0a3060', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: '#1e4080' },
  waterChipTxt: { color: '#60a5fa', fontSize: 13, fontWeight: '900' },
});
