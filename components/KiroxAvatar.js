import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Line, Path } from 'react-native-svg';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedLine   = Animated.createAnimatedComponent(Line);
const AnimatedView   = Animated.View;

export default function KiroxAvatar({
  expression = 'idle',
  speaking   = false,
  listening  = false,
  size       = 160,
}) {
  const glowOpacity    = useSharedValue(0.5);
  const coreR          = useSharedValue(8);
  const speakR         = useSharedValue(12);
  const scanY          = useSharedValue(20);
  const bracketOpacity = useSharedValue(0.35);

  const glowColor = speaking ? '#00d4ff' : listening ? '#f59e0b' : '#60A5FA';

  useEffect(() => {
    const hi = speaking ? 1.0 : listening ? 0.9 : 0.65;
    const lo = speaking ? 0.4 : listening ? 0.3 : 0.10;
    const ms = speaking ? 220 : listening ? 480 : 2000;
    glowOpacity.value = withRepeat(
      withSequence(
        withTiming(hi, { duration: ms, easing: Easing.inOut(Easing.sin) }),
        withTiming(lo, { duration: ms, easing: Easing.inOut(Easing.sin) })
      ), -1
    );
  }, [speaking, listening]);

  useEffect(() => {
    coreR.value = withRepeat(
      withSequence(
        withTiming(speaking ? 18 : 10, { duration: speaking ? 180 : 1800, easing: Easing.inOut(Easing.ease) }),
        withTiming(speaking ? 10 : 7,  { duration: speaking ? 180 : 1800, easing: Easing.inOut(Easing.ease) })
      ), -1
    );
  }, [speaking]);

  useEffect(() => {
    if (!speaking) { speakR.value = withTiming(12, { duration: 150 }); return; }
    speakR.value = withRepeat(
      withSequence(
        withTiming(36, { duration: 170, easing: Easing.out(Easing.ease) }),
        withTiming(18, { duration: 170, easing: Easing.in(Easing.ease) })
      ), -1
    );
  }, [speaking]);

  useEffect(() => {
    scanY.value = 20;
    scanY.value = withRepeat(
      withTiming(180, { duration: 3200, easing: Easing.linear }),
      -1, false
    );
  }, []);

  useEffect(() => {
    bracketOpacity.value = withRepeat(
      withSequence(
        withTiming(0.72, { duration: 1600, easing: Easing.inOut(Easing.ease) }),
        withTiming(0.20, { duration: 1600, easing: Easing.inOut(Easing.ease) })
      ), -1
    );
  }, []);

  const glowStyle    = useAnimatedStyle(() => ({ opacity: glowOpacity.value }));
  const bracketStyle = useAnimatedStyle(() => ({ opacity: bracketOpacity.value }));
  const coreProps    = useAnimatedProps(() => ({ r: coreR.value }));
  const speakProps   = useAnimatedProps(() => ({ r: speakR.value }));
  const scanProps    = useAnimatedProps(() => ({ y1: scanY.value, y2: scanY.value }));

  const B = 14, P = 7;

  return (
    <View style={{ width: size, height: size }}>

      {/* Animated glow rings */}
      <AnimatedView style={[{ position: 'absolute', width: size, height: size }, glowStyle]}>
        <Svg width={size} height={size} viewBox="0 0 200 200">
          <Circle cx={100} cy={100} r={97} fill="none" stroke={glowColor} strokeWidth={2.5} />
          <Circle cx={100} cy={100} r={90} fill="none" stroke={glowColor} strokeWidth={1} opacity={0.35} />
        </Svg>
      </AnimatedView>

      {/* Corner targeting brackets — only at larger sizes */}
      {size >= 50 && (
        <AnimatedView style={[{ position: 'absolute', width: size, height: size }, bracketStyle]}>
          <Svg width={size} height={size} viewBox="0 0 200 200">
            <Path d={`M ${P+B} ${P} L ${P} ${P} L ${P} ${P+B}`}
              fill="none" stroke={glowColor} strokeWidth={2.2} strokeLinecap="square" />
            <Path d={`M ${200-P-B} ${P} L ${200-P} ${P} L ${200-P} ${P+B}`}
              fill="none" stroke={glowColor} strokeWidth={2.2} strokeLinecap="square" />
            <Path d={`M ${P+B} ${200-P} L ${P} ${200-P} L ${P} ${200-P-B}`}
              fill="none" stroke={glowColor} strokeWidth={2.2} strokeLinecap="square" />
            <Path d={`M ${200-P-B} ${200-P} L ${200-P} ${200-P} L ${200-P} ${200-P-B}`}
              fill="none" stroke={glowColor} strokeWidth={2.2} strokeLinecap="square" />
            {/* Mid-edge ticks */}
            <Path d={`M 97 ${P} L 103 ${P}`}         fill="none" stroke={glowColor} strokeWidth={1.4} opacity={0.55} />
            <Path d={`M 97 ${200-P} L 103 ${200-P}`} fill="none" stroke={glowColor} strokeWidth={1.4} opacity={0.55} />
            <Path d={`M ${P} 97 L ${P} 103`}         fill="none" stroke={glowColor} strokeWidth={1.4} opacity={0.55} />
            <Path d={`M ${200-P} 97 L ${200-P} 103`} fill="none" stroke={glowColor} strokeWidth={1.4} opacity={0.55} />
          </Svg>
        </AnimatedView>
      )}

      {/* Face + features */}
      <Svg width={size} height={size} viewBox="0 0 200 200">

        {/* Dark base */}
        <Circle cx={100} cy={100} r={84} fill="#06101e" />
        <Circle cx={100} cy={100} r={84} fill="none" stroke="#1e3a5a" strokeWidth={1.5} />

        {/* Segmented outer HUD ring */}
        <Circle cx={100} cy={100} r={74} fill="none" stroke={glowColor}
          strokeWidth={1} strokeDasharray="7 5" opacity={0.22} />

        {/* Inner structural ring */}
        <Circle cx={100} cy={100} r={60} fill="none" stroke={glowColor}
          strokeWidth={0.6} opacity={0.14} />

        {/* Scan line sweep */}
        <AnimatedLine x1={20} x2={180} animatedProps={scanProps}
          stroke={glowColor} strokeWidth={1} opacity={0.14} />

        {/* Cardinal ticks at N/S/E/W */}
        <Path d="M 100 18 L 100 28" stroke={glowColor} strokeWidth={1.8} opacity={0.45} strokeLinecap="round" />
        <Path d="M 100 172 L 100 182" stroke={glowColor} strokeWidth={1.8} opacity={0.45} strokeLinecap="round" />
        <Path d="M 18 100 L 28 100"  stroke={glowColor} strokeWidth={1.8} opacity={0.45} strokeLinecap="round" />
        <Path d="M 172 100 L 182 100" stroke={glowColor} strokeWidth={1.8} opacity={0.45} strokeLinecap="round" />

        {/* 45° diagonal ticks */}
        <Path d="M 41 41 L 47 47"   stroke={glowColor} strokeWidth={1} opacity={0.28} strokeLinecap="round" />
        <Path d="M 159 41 L 153 47" stroke={glowColor} strokeWidth={1} opacity={0.28} strokeLinecap="round" />
        <Path d="M 41 159 L 47 153" stroke={glowColor} strokeWidth={1} opacity={0.28} strokeLinecap="round" />
        <Path d="M 159 159 L 153 153" stroke={glowColor} strokeWidth={1} opacity={0.28} strokeLinecap="round" />

        {/* Outer hexagon (arc-reactor frame) */}
        <Path d="M100 64 L130 82 L130 118 L100 136 L70 118 L70 82 Z"
          fill="none" stroke={glowColor} strokeWidth={0.9} opacity={0.20} />

        {/* Inner hexagon */}
        <Path d="M100 80 L116 89 L116 111 L100 120 L84 111 L84 89 Z"
          fill="none" stroke={glowColor} strokeWidth={1.4} opacity={0.38} />

        {/* Listening ring */}
        {listening && (
          <Circle cx={100} cy={100} r={91} fill="none" stroke="#f59e0b" strokeWidth={2.2} opacity={0.65} />
        )}

        {/* Speaking ring — pulses outward */}
        {speaking && (
          <AnimatedCircle cx={100} cy={100} animatedProps={speakProps}
            fill="none" stroke={glowColor} strokeWidth={2} opacity={0.45} />
        )}

        {/* Data lines — left side */}
        <Line x1={28} y1={92}  x2={66} y2={92}  stroke={glowColor} strokeWidth={0.8} opacity={0.24} />
        <Line x1={28} y1={100} x2={62} y2={100} stroke={glowColor} strokeWidth={0.8} opacity={0.18} />
        <Line x1={28} y1={108} x2={66} y2={108} stroke={glowColor} strokeWidth={0.8} opacity={0.24} />

        {/* Data lines — right side */}
        <Line x1={134} y1={92}  x2={172} y2={92}  stroke={glowColor} strokeWidth={0.8} opacity={0.24} />
        <Line x1={138} y1={100} x2={172} y2={100} stroke={glowColor} strokeWidth={0.8} opacity={0.18} />
        <Line x1={134} y1={108} x2={172} y2={108} stroke={glowColor} strokeWidth={0.8} opacity={0.24} />

        {/* Bottom status bar */}
        <Line x1={72}  y1={150} x2={128} y2={150} stroke={glowColor} strokeWidth={0.9} opacity={0.28} />
        <Line x1={82}  y1={155} x2={118} y2={155} stroke={glowColor} strokeWidth={0.8} opacity={0.18} />

        {/* Core soft glow halos */}
        <Circle cx={100} cy={100} r={24} fill={glowColor} opacity={0.06} />
        <Circle cx={100} cy={100} r={16} fill={glowColor} opacity={0.10} />

        {/* Animated core */}
        <AnimatedCircle cx={100} cy={100} animatedProps={coreProps}
          fill={glowColor} opacity={0.88} />

        {/* Core highlight */}
        <Circle cx={100} cy={100} r={4} fill="#fff" opacity={0.50} />

      </Svg>
    </View>
  );
}
