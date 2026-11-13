import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import ShoppingListScreen from '../../components/ShoppingListScreen';

export default function Shopping() {
  const [focused, setFocused] = useState(false);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, [])
  );

  return <ShoppingListScreen isFocused={focused} />;
}
