import { View, Text, StyleSheet, ScrollView } from 'react-native';

export default function ErrorBoundary({ error, retry }: { error: any; retry: any }) {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Something went wrong</Text>
      <ScrollView style={styles.errorBox}>
        <Text style={styles.errorText}>{error?.message || String(error)}</Text>
        {error?.stack && <Text style={styles.stack}>{error.stack}</Text>}
      </ScrollView>
      <Text style={styles.retry} onPress={retry}>Tap to retry</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#050509',
    padding: 20,
    justifyContent: 'center',
  },
  title: {
    color: '#ff4444',
    fontSize: 24,
    fontWeight: 'bold',
    marginBottom: 20,
    textAlign: 'center',
  },
  errorBox: {
    backgroundColor: '#1a1a1a',
    padding: 15,
    borderRadius: 12,
    marginBottom: 20,
    maxHeight: 400,
  },
  errorText: {
    color: '#ffaaaa',
    fontFamily: 'monospace',
    fontSize: 14,
    lineHeight: 20,
  },
  stack: {
    color: '#888',
    fontFamily: 'monospace',
    fontSize: 12,
    marginTop: 10,
    lineHeight: 16,
  },
  retry: {
    color: '#00ff9f',
    textAlign: 'center',
    fontSize: 18,
    fontWeight: '600',
    padding: 15,
    backgroundColor: '#1a2332',
    borderRadius: 12,
  },
});
