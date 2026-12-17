// Asked once before any Live Train photo goes to the AI. "Count reps only" keeps everything on the
// phone: reps are still counted by on-device body tracking, with no form checks or weight reads.
import React from "react";
import { Modal, ScrollView, Text, TouchableOpacity, View } from "react-native";

export default function PhotoConsentModal({ visible, theme, isIpCamera = false, onAllow, onDecline }) {
  const TEXT = theme?.text || "#EAF2FF";
  const MUTED = theme?.muted || "#8A96AD";
  const CARD = theme?.card || "#091427";
  const BORDER = theme?.border || "#1E2A44";
  const PRIMARY = theme?.accent || "#60A5FA";

  const point = (text) => (
    <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
      <Text style={{ color: PRIMARY, fontSize: 14, fontWeight: "900" }}>•</Text>
      <Text style={{ color: TEXT, fontSize: 14, lineHeight: 20, flex: 1 }}>{text}</Text>
    </View>
  );

  return (
    <Modal visible={!!visible} transparent animationType="fade" onRequestClose={onDecline}>
      <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.7)", justifyContent: "center", padding: 20 }}>
        <View style={{ backgroundColor: CARD, borderRadius: 18, borderWidth: 1, borderColor: BORDER, padding: 20, maxHeight: "90%" }}>
          <ScrollView>
            <Text style={{ color: TEXT, fontSize: 19, fontWeight: "900" }}>Live Train and your photos</Text>
            {point("Kirox counts your reps on your phone. Nothing leaves the phone for that.")}
            {point(isIpCamera
              ? "With photos on, Kirox sends a photo from your camera every few seconds to Google's Gemini AI, through Kirox's server. That's how it sees your sets, checks your form and reads the weight."
              : "With photos on, Kirox sends a few still photos from each set to Google's Gemini AI, through Kirox's server, to check your form and read the weight.")}
            {point("The photos can show you, your room and anyone else in view.")}
            {point(isIpCamera
              ? "With photos off, the IP camera can't follow your sets. You can switch to the phone camera, which counts reps on the phone."
              : "With photos off, reps are still counted on the phone, but there are no form checks or weight reads.")}
            <Text style={{ color: MUTED, fontSize: 12, marginTop: 14 }}>You can change this any time in Live Train.</Text>
          </ScrollView>
          <TouchableOpacity
            onPress={onAllow}
            style={{ marginTop: 18, backgroundColor: PRIMARY, borderRadius: 12, paddingVertical: 13, alignItems: "center" }}
            activeOpacity={0.85}
          >
            <Text style={{ color: "#050509", fontSize: 15, fontWeight: "900" }}>Allow photos</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onDecline}
            style={{ marginTop: 10, borderRadius: 12, borderWidth: 1, borderColor: BORDER, paddingVertical: 12, alignItems: "center" }}
            activeOpacity={0.85}
          >
            <Text style={{ color: TEXT, fontSize: 14, fontWeight: "800" }}>Count reps only</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}
