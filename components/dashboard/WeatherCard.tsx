import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { AppColors } from '../../constants/theme';

interface WeatherCardProps {
  weather: any;
  location: string;
  onRefresh?: () => void;
  loading?: boolean;
}

export default function WeatherCard({ 
  weather, 
  location = "Current Location", 
  onRefresh,
  loading = false 
}: WeatherCardProps) {
  const BG = AppColors.card;
  const TEXT = AppColors.text;
  const MUTED = AppColors.muted;
  const ACCENT = AppColors.accent;

  const describeWeather = (code: number) => {
    if (code === 0) return { label: "Clear sky", emoji: "☀️" };
    if (code <= 2) return { label: "Partly cloudy", emoji: "⛅" };
    if (code === 3) return { label: "Overcast", emoji: "☁️" };
    if (code <= 49) return { label: "Foggy", emoji: "🌫️" };
    if (code <= 59) return { label: "Drizzle", emoji: "🌦️" };
    if (code <= 69) return { label: "Rain", emoji: "🌧️" };
    if (code <= 79) return { label: "Snow", emoji: "❄️" };
    if (code <= 82) return { label: "Rain showers", emoji: "🌧️" };
    if (code <= 86) return { label: "Snow showers", emoji: "🌨️" };
    if (code <= 99) return { label: "Thunderstorm", emoji: "⛈️" };
    return { label: "Unknown", emoji: "🌡️" };
  };

  const weatherInfo = weather?.current ? describeWeather(weather.current.weathercode) : null;
  const temp = weather?.current?.temperature_2m ?? '--';

  return (
    <TouchableOpacity 
      style={[styles.weatherCard, { backgroundColor: BG }]} 
      onPress={onRefresh}
      disabled={loading}
    >
      <View style={styles.weatherLeft}>
        <Text style={styles.weatherEmoji}>
          {weatherInfo?.emoji || "🌡️"}
        </Text>
        <View>
          <Text style={[styles.weatherCity, { color: TEXT }]}>{location}</Text>
          <Text style={[styles.weatherCondition, { color: MUTED }]}>
            {weatherInfo?.label || "Weather unavailable"}
          </Text>
        </View>
      </View>

      <View style={styles.weatherRight}>
        <Text style={[styles.weatherTemp, { color: TEXT }]}>
          {temp}°
        </Text>
        {onRefresh && (
          <Text style={[styles.weatherHighLow, { color: MUTED }]}>
            {loading ? "Refreshing..." : "Tap to refresh"}
          </Text>
        )}
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  weatherCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(148,163,184,0.12)",
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginBottom: 16,
  },
  weatherLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  weatherEmoji: {
    fontSize: 32,
  },
  weatherCity: {
    fontSize: 16,
    fontWeight: "800",
  },
  weatherCondition: {
    fontSize: 13,
    marginTop: 2,
  },
  weatherRight: {
    alignItems: "flex-end",
  },
  weatherTemp: {
    fontSize: 36,
    fontWeight: "900",
  },
  weatherHighLow: {
    fontSize: 11,
    fontWeight: "700",
    marginTop: 4,
  },
});
