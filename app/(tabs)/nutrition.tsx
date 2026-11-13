import { useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import NutritionBuilder from '../../components/NutritionBuilder';
import NutritionLog from '../../components/NutritionLog';

export default function Nutrition() {
  const [showBuilder, setShowBuilder] = useState(false);
  const isFocused = useIsFocused();

  if (showBuilder) {
    return (
      <NutritionBuilder
        onDone={() => setShowBuilder(false)}
        onCancel={() => setShowBuilder(false)}
      />
    );
  }

  return (
    <NutritionLog
      onAdd={() => setShowBuilder(true)}
      isFocused={isFocused}
    />
  );
}
