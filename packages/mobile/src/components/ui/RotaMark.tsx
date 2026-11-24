/**
 * Rota brand mark: a three-segment "rota" wheel around a shift clock.
 * RotaRing and RotaClock are exported separately so the splash can spin the ring;
 * RotaMark is the static composite for everywhere else.
 */

import React from 'react';
import { View } from 'react-native';
import Svg, { Circle, Defs, G, LinearGradient, Line, Stop } from 'react-native-svg';
import { emerald, splash, logoTile } from '../../theme/brand';
import { useSvgId } from '../../hooks/useSvgId';

const RING_R = 38;
const RING_C = 2 * Math.PI * RING_R;
const SEGMENTS = 3;
const GAP = 16;
const DASH = RING_C / SEGMENTS - GAP;

/** The Rota mark: a three-segment "rota" wheel around a shift clock. */
export const RotaRing: React.FC<{ size?: number }> = ({ size = 112 }) => {
  const gradId = useSvgId('ringStroke');
  return (
  <Svg width={size} height={size} viewBox="0 0 100 100">
    <Defs>
      <LinearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
        <Stop offset="0" stopColor={splash.white} />
        <Stop offset="1" stopColor={emerald[300]} />
      </LinearGradient>
    </Defs>
    <Circle
      cx="50"
      cy="50"
      r={RING_R}
      stroke={`url(#${gradId})`}
      strokeWidth={8}
      strokeLinecap="round"
      strokeDasharray={`${DASH} ${GAP}`}
      fill="none"
      rotation={-90}
      origin="50, 50"
    />
  </Svg>
  );
};

export const RotaClock: React.FC<{ size?: number }> = ({ size = 112 }) => {
  const fillId = useSvgId('clockFill');
  return (
  <Svg width={size} height={size} viewBox="0 0 100 100">
    <Defs>
      <LinearGradient id={fillId} x1="0" y1="0" x2="1" y2="1">
        <Stop offset="0" stopColor={splash.white} />
        <Stop offset="1" stopColor={emerald[200]} />
      </LinearGradient>
    </Defs>
    <Circle cx="50" cy="50" r="21" fill={`url(#${fillId})`} />
    <G stroke={emerald[800]} strokeWidth={4.5} strokeLinecap="round">
      <Line x1="50" y1="50" x2="50" y2="37" />
      <Line x1="50" y1="50" x2="60" y2="55" />
    </G>
    <Circle cx="50" cy="50" r="2.6" fill={emerald[800]} />
  </Svg>
  );
};

export const RotaMark: React.FC<{ size?: number }> = ({ size = 112 }) => (
  <View style={{ width: size, height: size }}>
    <View style={{ position: 'absolute' }}>
      <RotaRing size={size} />
    </View>
    <View style={{ position: 'absolute' }}>
      <RotaClock size={size} />
    </View>
  </View>
);

/**
 * Flat logo tile used in auth screens and the tab header: brand-bright rounded square,
 * white segmented ring, white clock face, dark-green hands (design-reference SignIn, Schedule).
 */
export const RotaLogoTile: React.FC<{ size?: number; accessibilityLabel?: string }> = ({
  size = 40,
  accessibilityLabel,
}) => {
  const glyph = Math.round(size * 0.72);
  return (
    <View
      accessible={Boolean(accessibilityLabel)}
      accessibilityRole={accessibilityLabel ? 'image' : undefined}
      accessibilityLabel={accessibilityLabel}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.3),
        backgroundColor: logoTile.tile,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Svg width={glyph} height={glyph} viewBox="0 0 100 100">
        <Circle
          cx="50"
          cy="50"
          r={RING_R}
          stroke={logoTile.ring}
          strokeWidth={9}
          strokeLinecap="round"
          strokeDasharray="63.6 16"
          fill="none"
          rotation={-90}
          origin="50, 50"
        />
        <Circle cx="50" cy="50" r="20" fill={logoTile.ring} />
        <G stroke={logoTile.hands} strokeWidth={5} strokeLinecap="round">
          <Line x1="50" y1="50" x2="50" y2="38" />
          <Line x1="50" y1="50" x2="59" y2="55" />
        </G>
      </Svg>
    </View>
  );
};
