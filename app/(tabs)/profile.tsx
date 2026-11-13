import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import LockScreen from '../../components/LockScreen.js';
import PlanSetupScreen from '../../components/PlanSetupScreen';
import SettingsScreen from '../../components/SettingsScreen.js';
import { useTheme } from '../../contexts/ThemeContext';
import { factoryResetKirox, signOutKirox } from '../../lib/authLifecycle';
import { loadProfile, saveProfile } from '../../lib/profileStore';

const PIN_KEY = 'kirox_user_pin';

export default function Profile() {
  const { theme } = useTheme();
  const [showSettings, setShowSettings] = useState(false);
  const [planMode, setPlanMode] = useState<'combined' | 'nutrition' | null>(null);
  const [pinEnabled, setPinEnabled] = useState(false);
  const [showPinSetup, setShowPinSetup] = useState(false);
  const [showEditProfile, setShowEditProfile] = useState(false);
  const [profile, setProfile] = useState({ name: '', bio: '' });
  const [editName, setEditName] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  useEffect(() => {
    SecureStore.getItemAsync(PIN_KEY)
      .then(v => setPinEnabled(!!v))
      .catch(() => {});

    loadProfile()
      .then((value) => setProfile({ name: value?.name || '', bio: value?.bio || '' }))
      .catch(() => {});
  }, []);

  const handleOpenEditProfile = useCallback(async () => {
    const profile = await loadProfile().catch(() => ({ name: '', bio: '' }));
    setEditName(profile.name || '');
    setEditBio(profile.bio || '');
    setShowEditProfile(true);
  }, []);

  const handleSaveProfile = useCallback(async () => {
    setEditSaving(true);
    try {
      const existing = await loadProfile().catch(() => ({}));
      const nextProfile = { ...existing, name: editName.trim(), bio: editBio.trim() };
      await saveProfile(nextProfile);
      setProfile({ name: nextProfile.name || '', bio: nextProfile.bio || '' });
      setShowEditProfile(false);
    } catch {
      Alert.alert('Error', 'Could not save profile. Try again.');
    } finally {
      setEditSaving(false);
    }
  }, [editName, editBio]);

  const handleRebuildWorkout = useCallback(() => setPlanMode('combined'), []);
  const handleRebuildNutrition = useCallback(() => setPlanMode('nutrition'), []);
  const handlePlanDone = useCallback(() => setPlanMode(null), []);
  const handleSignOut = useCallback(async () => { await signOutKirox(); }, []);
  const handleFactoryReset = useCallback(async () => {
    await factoryResetKirox();
  }, []);
  const handleSetupPin = useCallback(() => setShowPinSetup(true), []);
  const handlePinSetupComplete = useCallback(() => { setPinEnabled(true); setShowPinSetup(false); }, []);
  const handleRemovePin = useCallback(async () => {
    await SecureStore.deleteItemAsync(PIN_KEY);
    setPinEnabled(false);
  }, []);

  return (
    <>
      <ScrollView style={[styles.screen, { backgroundColor: theme.bg }]} contentContainerStyle={styles.content}>
        <View style={[styles.heroCard, { backgroundColor: theme.card, borderColor: theme.border }]}> 
          <View style={[styles.avatar, { backgroundColor: theme.accent + '22', borderColor: theme.accent + '44' }]}>
            <Text style={[styles.avatarText, { color: theme.accent }]}>
              {(profile.name || 'Me').slice(0, 2).toUpperCase()}
            </Text>
          </View>
          <Text style={[styles.title, { color: theme.text }]}>{profile.name || 'Your profile'}</Text>
          <Text style={[styles.subtitle, { color: theme.muted }]}>
            {profile.bio || 'Kirox is shifting from community features toward planning, coaching, and execution.'}
          </Text>

          <View style={styles.primaryRow}>
            <TouchableOpacity style={[styles.primaryButton, { backgroundColor: theme.accent }]} onPress={handleOpenEditProfile} activeOpacity={0.85}>
              <Text style={styles.primaryButtonText}>Edit profile</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.secondaryButton, { borderColor: theme.border, backgroundColor: theme.cardInner }]} onPress={() => setShowSettings(true)} activeOpacity={0.85}>
              <Text style={[styles.secondaryButtonText, { color: theme.text }]}>Settings</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={[styles.sectionCard, { backgroundColor: theme.card, borderColor: theme.border }]}> 
          <Text style={[styles.sectionKicker, { color: theme.accent }]}>Planning</Text>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>Plan rebuild tools stay available here.</Text>
          <Text style={[styles.sectionBody, { color: theme.muted }]}>Use these when your goal changes and you want Kirox to generate a fresh workout or nutrition direction.</Text>
          <TouchableOpacity style={[styles.blockButton, { borderColor: theme.border, backgroundColor: theme.cardInner }]} onPress={handleRebuildWorkout} activeOpacity={0.8}>
            <Text style={[styles.blockButtonTitle, { color: theme.text }]}>Rebuild workout plan</Text>
            <Text style={[styles.blockButtonBody, { color: theme.muted }]}>Generate a new training plan around your current goal.</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.blockButton, { borderColor: theme.border, backgroundColor: theme.cardInner }]} onPress={handleRebuildNutrition} activeOpacity={0.8}>
            <Text style={[styles.blockButtonTitle, { color: theme.text }]}>Rebuild nutrition plan</Text>
            <Text style={[styles.blockButtonBody, { color: theme.muted }]}>Update calories, macros, and meal targets.</Text>
          </TouchableOpacity>
        </View>

        <View style={[styles.sectionCard, { backgroundColor: theme.card, borderColor: theme.border }]}> 
          <Text style={[styles.sectionKicker, { color: theme.orange }]}>Security</Text>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>Device lock and account access.</Text>
          <TouchableOpacity style={[styles.blockButton, { borderColor: theme.border, backgroundColor: theme.cardInner }]} onPress={pinEnabled ? handleRemovePin : handleSetupPin} activeOpacity={0.8}>
            <Text style={[styles.blockButtonTitle, { color: theme.text }]}>{pinEnabled ? 'Remove PIN lock' : 'Set up PIN lock'}</Text>
            <Text style={[styles.blockButtonBody, { color: theme.muted }]}>{pinEnabled ? 'Disable the current lock screen PIN.' : 'Add a lock screen PIN for quick device privacy.'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.blockButton, { borderColor: theme.border, backgroundColor: theme.cardInner }]} onPress={() => setShowSettings(true)} activeOpacity={0.8}>
            <Text style={[styles.blockButtonTitle, { color: theme.text }]}>Open full settings</Text>
            <Text style={[styles.blockButtonBody, { color: theme.muted }]}>Theme, household, units, diagnostics, and account settings.</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.blockButton, { borderColor: theme.red + '44', backgroundColor: theme.red + '12' }]} onPress={handleSignOut} activeOpacity={0.8}>
            <Text style={[styles.blockButtonTitle, { color: theme.red }]}>Sign out</Text>
            <Text style={[styles.blockButtonBody, { color: theme.muted }]}>Leave this device and return to the auth screen.</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      <Modal visible={showSettings} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setShowSettings(false)}>
        {/* @ts-ignore */}
        <SettingsScreen
          pinEnabled={pinEnabled}
          onSetupPin={handleSetupPin}
          onRemovePin={handleRemovePin}
          onRebuildWorkoutPlan={handleRebuildWorkout}
          onRebuildNutritionPlan={handleRebuildNutrition}
          onSignOut={handleSignOut}
          onFactoryReset={handleFactoryReset}
        />
      </Modal>

      <Modal visible={planMode !== null} animationType="slide" presentationStyle="fullScreen" onRequestClose={handlePlanDone}>
        {planMode !== null && (
          // @ts-ignore
          <PlanSetupScreen mode={planMode} onDone={handlePlanDone} />
        )}
      </Modal>

      <Modal visible={showPinSetup} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setShowPinSetup(false)}>
        {/* @ts-ignore */}
        <LockScreen mode="setup" onSetupComplete={handlePinSetupComplete} />
      </Modal>

      {/* Edit Profile modal */}
      <Modal visible={showEditProfile} animationType="slide" transparent onRequestClose={() => setShowEditProfile(false)}>
        <View style={ep.overlay}>
          <View style={ep.sheet}>
            <View style={ep.handle} />
            <Text style={ep.title}>Edit Profile</Text>

            <Text style={ep.label}>Display name</Text>
            <TextInput
              style={ep.input}
              value={editName}
              onChangeText={setEditName}
              placeholder="Your name"
              placeholderTextColor="#64748B"
              maxLength={40}
              returnKeyType="next"
            />

            <Text style={ep.label}>Bio</Text>
            <TextInput
              style={[ep.input, ep.bioInput]}
              value={editBio}
              onChangeText={setEditBio}
              placeholder="Tell people a bit about yourself…"
              placeholderTextColor="#64748B"
              multiline
              maxLength={160}
            />
            <Text style={ep.charCount}>{editBio.length}/160</Text>

            <View style={ep.btnRow}>
              <TouchableOpacity style={ep.cancelBtn} onPress={() => setShowEditProfile(false)}>
                <Text style={ep.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={ep.saveBtn} onPress={handleSaveProfile} disabled={editSaving}>
                {editSaving
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <Text style={ep.saveText}>Save</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 14, paddingBottom: 32 },
  heroCard: { borderWidth: 1, borderRadius: 24, padding: 20, gap: 12 },
  avatar: { width: 68, height: 68, borderRadius: 34, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 24, fontWeight: '900' },
  title: { fontSize: 28, fontWeight: '900', letterSpacing: -0.6 },
  subtitle: { fontSize: 14, lineHeight: 21 },
  primaryRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  primaryButton: { flex: 1, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  primaryButtonText: { color: '#fff', fontSize: 15, fontWeight: '900' },
  secondaryButton: { flex: 1, borderWidth: 1, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  secondaryButtonText: { fontSize: 15, fontWeight: '800' },
  sectionCard: { borderWidth: 1, borderRadius: 24, padding: 18, gap: 12 },
  sectionKicker: { fontSize: 12, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.8 },
  sectionTitle: { fontSize: 18, fontWeight: '900' },
  sectionBody: { fontSize: 14, lineHeight: 20 },
  blockButton: { borderWidth: 1, borderRadius: 18, padding: 14, gap: 4 },
  blockButtonTitle: { fontSize: 15, fontWeight: '800' },
  blockButtonBody: { fontSize: 13, lineHeight: 18 },
});

const ep = StyleSheet.create({
  overlay:    { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet:      { backgroundColor: '#091427', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, paddingBottom: 40 },
  handle:     { width: 40, height: 4, borderRadius: 2, backgroundColor: '#1e3a5f', alignSelf: 'center', marginBottom: 18 },
  title:      { color: '#EAF2FF', fontSize: 20, fontWeight: '900', marginBottom: 20 },
  label:      { color: '#8EA0BD', fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 },
  input:      { backgroundColor: '#0D1A31', color: '#EAF2FF', borderRadius: 12, borderWidth: 1, borderColor: 'rgba(96,165,250,0.2)', paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, marginBottom: 16 },
  bioInput:   { height: 90, textAlignVertical: 'top' },
  charCount:  { color: '#64748B', fontSize: 11, textAlign: 'right', marginTop: -12, marginBottom: 20 },
  btnRow:     { flexDirection: 'row', gap: 10, marginTop: 4 },
  cancelBtn:  { flex: 1, paddingVertical: 14, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(148,163,184,0.2)', alignItems: 'center' },
  cancelText: { color: '#8EA0BD', fontSize: 15, fontWeight: '700' },
  saveBtn:    { flex: 2, paddingVertical: 14, borderRadius: 14, backgroundColor: '#60A5FA', alignItems: 'center' },
  saveText:   { color: '#fff', fontSize: 15, fontWeight: '900' },
});
