/**
 * SHADOW design system, from the Figma design ("Shadow Agent Job Search"):
 * warm canvas, deep indigo surfaces, cobalt for actions, teal for good news.
 * Bricolage Grotesque for headings, Source Sans 3 for everything you read.
 *
 * Motion rules (Reanimated, UI thread): press = 120ms scale to 0.97; small state = 150–250ms ease-out/in-out;
 * sheets = spring that carries the finger's velocity. Tabs never slide. Reduced motion is respected.
 */
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import {
  ActivityIndicator, Modal, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions,
  type LayoutRectangle, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle,
} from "react-native";
import { GestureDetector, GestureHandlerRootView, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  Easing, Extrapolation, cubicBezier, interpolate, useAnimatedProps, useAnimatedStyle, useReducedMotion,
  useSharedValue, withSpring, withTiming,
} from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Polygon } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import { useAuth } from "../lib/auth";
import brand from "./brand.json";

// ---------- tokens ----------
export const T = {
  canvas: "#F6F5F2",
  pure: "#FFFFFF",
  mist: "#EDECE8",
  divider: "#E4E3DD",
  indigo: "#1B2242",
  indigoMid: "#28356B",
  indigoLift: "#232C57",
  cobalt: "#3558F5",
  cobaltSoft: "#EAF0FF",
  teal: "#0E8A72",
  tealSoft: "#E4F6F1",
  tealBright: "#18B89A",
  mint: "#66E5CA",
  coral: "#DC3A32",
  coralSoft: "#FEEEED",
  marigold: "#B86B08",
  marigoldSoft: "#FEF4E2",
  plum: "#6D35D4",
  plumSoft: "#F2ECFE",
  ink: "#171A26",
  slate: "#565D73",
  muted: "#7D8399", // 4.6:1 on canvas
  obsidian: "#111214",
  terracotta: "#DC5636",
  onIndigo: "rgba(255,255,255,0.74)",
  onIndigoFaint: "rgba(255,255,255,0.56)",
};

/** Older names some screens still use; they point at the palette above. */
export const C = {
  bg: T.canvas, card: T.pure, text: T.ink, sub: T.slate, faint: T.muted, line: T.divider,
  primary: T.cobalt, primarySoft: T.cobaltSoft, green: T.teal, greenSoft: T.tealSoft,
  amber: T.marigold, amberSoft: T.marigoldSoft, red: T.coral, redSoft: T.coralSoft,
};

/** Android ignores fontWeight on custom fonts, so each weight is its own family. */
export const F = {
  display: "BricolageGrotesque_600SemiBold",
  displayBold: "BricolageGrotesque_700Bold",
  body: "SourceSans3_400Regular",
  medium: "SourceSans3_500Medium",
  semibold: "SourceSans3_600SemiBold",
  bold: "SourceSans3_700Bold",
};

export const shadow = {
  soft: { boxShadow: "0px 2px 10px rgba(27,34,66,0.05)" } as ViewStyle,
  hair: { boxShadow: "0px 1px 3px rgba(27,34,66,0.07)" } as ViewStyle,
  deck: { boxShadow: "0px 18px 40px -18px rgba(27,34,66,0.6)" } as ViewStyle,
  cta: { boxShadow: "0px 10px 22px -10px rgba(53,88,245,0.6)" } as ViewStyle,
};

export const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
export const EASE_IN_OUT = Easing.bezier(0.77, 0, 0.175, 1);
const CSS_EASE_OUT = cubicBezier(0.23, 1, 0.32, 1);

/** Space the floating dock covers at the bottom of tab screens. */
export const DOCK_SPACE = 124;
/** Content never gets wider than this, so tablets and landscape read like a column, not a stretched phone. */
export const MAX_WIDTH = 680;

/** Screen-size helpers. `compact` = small phones (< 360dp wide). */
export function useLayout() {
  const { width } = useWindowDimensions();
  return { width, compact: width < 360, wide: width >= 600 };
}

// ---------- colour themes for platforms and schedule kinds ----------
export type Theme = { accent: string; soft: string; text: string };
const NEUTRAL: Theme = { accent: T.slate, soft: T.mist, text: "#383E52" };
const PLATFORM_THEMES: [RegExp, Theme][] = [
  [/linkedin/, { accent: "#0A66C2", soft: "#EAF3FC", text: "#09529B" }],
  [/naukri/, { accent: T.cobalt, soft: T.cobaltSoft, text: "#2442CC" }],
  [/indeed/, { accent: T.indigoMid, soft: "#ECEFFA", text: T.indigo }],
  [/glassdoor|greenhouse/, { accent: T.teal, soft: T.tealSoft, text: "#0B6E5B" }],
  [/wellfound|angel/, { accent: "#D95B38", soft: "#FDF0EB", text: "#B54526" }],
  [/unstop|ashby/, { accent: T.plum, soft: T.plumSoft, text: "#5726B3" }],
  [/hackerearth|workday/, { accent: T.marigold, soft: T.marigoldSoft, text: "#94560A" }],
  [/gradpartner/, { accent: "#B83280", soft: "#FCEBF5", text: "#962668" }],
  [/google/, { accent: T.coral, soft: T.coralSoft, text: "#B32A23" }],
  [/lever/, { accent: T.cobalt, soft: T.cobaltSoft, text: "#2442CC" }],
  [/smartrecruiters|workable/, { accent: T.indigoMid, soft: "#ECEFFA", text: T.indigo }],
];
export function platformTheme(name?: string | null): Theme {
  const n = (name ?? "").toLowerCase();
  return PLATFORM_THEMES.find(([re]) => re.test(n))?.[1] ?? NEUTRAL;
}

const KIND_THEMES: Record<string, Theme> = {
  interview: { accent: T.plum, soft: T.plumSoft, text: "#5726B3" },
  assessment: { accent: T.marigold, soft: T.marigoldSoft, text: "#94560A" },
  quiz: { accent: T.cobalt, soft: T.cobaltSoft, text: "#2442CC" },
  class: { accent: T.teal, soft: T.tealSoft, text: "#0B6E5B" },
  deadline: { accent: T.coral, soft: T.coralSoft, text: "#B32A23" },
};
export const kindTheme = (kind: string): Theme => KIND_THEMES[kind] ?? NEUTRAL;

/** Status → [text colour, background]. Used by Badge. */
const TONES: Record<string, [string, string]> = {
  applied: [T.cobalt, T.cobaltSoft], sent: [T.cobalt, T.cobaltSoft], matched: [T.cobalt, T.cobaltSoft],
  application: [T.cobalt, T.cobaltSoft], found: [T.slate, T.mist], other: [T.slate, T.mist],
  needs_review: ["#94560A", T.marigoldSoft], assessment: ["#94560A", T.marigoldSoft], quiz: ["#94560A", T.marigoldSoft],
  medium: ["#94560A", T.marigoldSoft], screening: ["#94560A", T.marigoldSoft],
  interview: [T.plum, T.plumSoft], booked: [T.plum, T.plumSoft],
  offer: [T.teal, T.tealSoft], replied: [T.teal, T.tealSoft], reply: [T.teal, T.tealSoft], on: [T.teal, T.tealSoft],
  rejected: [T.coral, T.coralSoft], rejection: [T.coral, T.coralSoft], high: [T.coral, T.coralSoft],
  low: [T.slate, T.mist], off: [T.slate, T.mist],
};

const pretty = (label: string) => {
  const t = label.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

// ---------- brand ----------
export function Logo({ size = 26, wordmark }: { size?: number; wordmark?: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }} accessible accessibilityLabel="Shadow Agent">
      <View style={{ backgroundColor: brand.background, borderRadius: size * 0.22 }}>
        <Svg width={size} height={size} viewBox="0 0 100 100">
          {brand.polygons.map((polygon, i) => (
            <Polygon key={i} points={polygon.map(([x, y]) => x + "," + y).join(" ")}
              fill={i === 0 ? brand.paper : brand.shadow} />
          ))}
        </Svg>
      </View>
      {wordmark ? (
        <Text style={{ fontFamily: F.display, fontSize: 17.5, letterSpacing: -0.4, color: T.ink }}>Shadow Agent</Text>
      ) : null}
    </View>
  );
}

export const initials = (name?: string | null) =>
  (name ?? "").split(/\s+/).filter(Boolean).map((n) => n[0]).join("").slice(0, 2).toUpperCase() || "·";

// ---------- press feedback ----------
type PressProps = {
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
  accessibilityLabel?: string;
  accessibilityRole?: "button" | "tab" | "switch" | "link";
  hitSlop?: number;
  /** Scale on press. 0.97 for cards and buttons; 0.94 for small round icons. */
  scale?: number;
};

/** Every tappable surface: feedback on press-in (scale), commit on release. Runs as a CSS transition on the UI thread. */
export function Press({ onPress, onLongPress, disabled, style, children, accessibilityLabel, accessibilityRole = "button", hitSlop, scale = 0.97 }: PressProps) {
  const [down, setDown] = useState(false);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled || !onPress}
      onPressIn={() => setDown(true)}
      onPressOut={() => setDown(false)}
      hitSlop={hitSlop}
      pressRetentionOffset={16}
      accessibilityRole={onPress ? accessibilityRole : undefined}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={disabled ? { disabled: true } : undefined}
    >
      <Animated.View
        style={[
          style,
          {
            transform: [{ scale: down ? scale : 1 }],
            transitionProperty: "transform",
            transitionDuration: 120,
            transitionTimingFunction: CSS_EASE_OUT,
          },
        ]}
      >
        {children}
      </Animated.View>
    </Pressable>
  );
}

// ---------- screen frame ----------
type IconName = ComponentProps<typeof Ionicons>["name"];

/** Header used on every tab: logo or title on the left, notifications and profile on the right. */
export function AppHeader({ title }: { title?: string }) {
  const { user } = useAuth();
  return (
    <View style={s.header}>
      {title ? (
        <Text style={s.screenTitle} accessibilityRole="header">{title}</Text>
      ) : (
        <Logo size={26} wordmark />
      )}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Press scale={0.92} hitSlop={6} onPress={() => router.navigate("/notifications")} accessibilityLabel="Notifications"
          style={[s.roundBtn, shadow.hair]}>
          <Ionicons name="notifications-outline" size={17} color={T.slate} />
        </Press>
        <Press scale={0.92} hitSlop={6} onPress={() => router.navigate("/more")} accessibilityLabel="Profile"
          style={[s.roundBtn, { backgroundColor: T.indigo }]}>
          <Text style={{ fontFamily: F.bold, fontSize: 12.5, color: "#fff" }}>{initials(user?.name)}</Text>
        </Press>
      </View>
    </View>
  );
}

/** Safe-area + header wrapper for tab screens, centred and width-capped on tablets. */
export function TabFrame({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <View style={s.column}>
        <AppHeader title={title} />
        {children}
      </View>
    </SafeAreaView>
  );
}

/** Deep indigo surface with a quiet diagonal gradient. The one dark, branded surface per screen. */
export function Deck({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ borderRadius: 22, overflow: "hidden" }, shadow.deck, style]}>
      <LinearGradient colors={[T.indigoMid, T.indigo, "#161C38"]} locations={[0, 0.55, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
        style={{ padding: 20 }}>
        {children}
      </LinearGradient>
    </View>
  );
}

// ---------- building blocks ----------
export function Badge({ label, tone, theme }: { label: string; tone?: string; theme?: Theme }) {
  const [fg, bg] = theme ? [theme.text, theme.soft] : TONES[tone ?? label] ?? [T.slate, T.mist];
  return (
    <View style={[s.badge, { backgroundColor: bg }]}>
      <Text style={[s.badgeText, { color: fg }]} numberOfLines={1}>{pretty(label)}</Text>
    </View>
  );
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  if (onPress) return <Press onPress={onPress} style={[s.card, shadow.soft, style]}>{children}</Press>;
  return <View style={[s.card, shadow.soft, style]}>{children}</View>;
}

export function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <View style={{ marginTop: 28 }}>
      <View style={s.sectionHead}>
        <Text style={s.sectionTitle} accessibilityRole="header">{title}</Text>
        {right}
      </View>
      {children}
    </View>
  );
}

export function LinkText({ title, onPress, color = T.cobalt }: { title: string; onPress: () => void; color?: string }) {
  return (
    <Pressable onPress={onPress} hitSlop={12} accessibilityRole="link">
      <Text style={{ fontFamily: F.bold, fontSize: 13, color }}>{title}</Text>
    </Pressable>
  );
}

export function Stat({ value, label, tone }: { value: number | string; label: string; tone?: string }) {
  return (
    <View style={[s.stat, shadow.soft]}>
      <Text style={[s.statValue, tone ? { color: tone } : null]}>{value}</Text>
      <Text style={s.statLabel}>{label}</Text>
    </View>
  );
}

type ButtonKind = "primary" | "secondary" | "danger" | "dark" | "mint";
const BTN: Record<ButtonKind, [string, string]> = {
  primary: [T.cobalt, "#fff"],
  secondary: [T.pure, T.ink],
  danger: [T.coralSoft, T.coral],
  dark: [T.indigo, "#fff"],
  mint: [T.tealBright, T.indigo],
};

export function Button({
  title, onPress, kind = "primary", busy, disabled, small, icon,
}: { title: string; onPress: () => void; kind?: ButtonKind; busy?: boolean; disabled?: boolean; small?: boolean; icon?: IconName }) {
  const [bg, fg] = BTN[kind];
  return (
    <Press
      onPress={onPress}
      disabled={busy || disabled}
      accessibilityLabel={title}
      style={[
        s.btn, small && s.btnSmall, { backgroundColor: bg },
        kind === "primary" && !small && shadow.cta, kind === "secondary" && shadow.hair,
        { opacity: disabled ? 0.45 : 1 },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
          {icon ? <Ionicons name={icon} size={small ? 14 : 16} color={fg} /> : null}
          <Text style={[s.btnText, small && { fontSize: 13 }, { color: fg }]} numberOfLines={1}>{title}</Text>
        </View>
      )}
    </Press>
  );
}

export function Field({ label, hint, onCanvas = true, ...props }: TextInputProps & { label: string; hint?: string; onCanvas?: boolean }) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ marginBottom: 16 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        placeholderTextColor={T.muted}
        selectionColor={T.cobalt}
        accessibilityLabel={label}
        {...props}
        onFocus={(e) => { setFocused(true); props.onFocus?.(e); }}
        onBlur={(e) => { setFocused(false); props.onBlur?.(e); }}
        style={[s.input, onCanvas ? [{ backgroundColor: T.pure }, shadow.hair] : { backgroundColor: T.canvas },
          { borderWidth: 1.5, borderColor: focused ? T.cobalt : "transparent" },
          props.multiline && { minHeight: 120, textAlignVertical: "top" }, props.style]}
      />
      {hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

export function Chip({ label, active, onPress, theme }: { label: string; active?: boolean; onPress: () => void; theme?: Theme }) {
  const bg = theme ? (active ? theme.accent : theme.soft) : active ? T.indigo : T.pure;
  const fg = theme ? (active ? "#fff" : theme.text) : active ? "#fff" : T.slate;
  return (
    <Press onPress={onPress} accessibilityLabel={label}
      style={[s.chip, { backgroundColor: bg, transitionProperty: "backgroundColor", transitionDuration: 160 } as ViewStyle, !active && !theme && shadow.hair]}>
      <Text style={{ fontFamily: theme ? F.bold : F.semibold, fontSize: 13, color: fg }}>{label}</Text>
    </Press>
  );
}

/** Segmented control. The white indicator glides between options (measured once, animated with transforms). */
export function Segmented<V extends string>({ options, value, onChange }: { options: { id: V; label: string }[]; value: V; onChange: (v: V) => void }) {
  const [layouts, setLayouts] = useState<Record<string, LayoutRectangle>>({});
  const x = useSharedValue(0);
  const w = useSharedValue(0);
  const reduced = useReducedMotion();

  useEffect(() => {
    const l = layouts[value];
    if (!l) return;
    if (!w.get() || reduced) {
      x.set(l.x);
      w.set(l.width);
      return;
    }
    x.set(withTiming(l.x, { duration: 240, easing: EASE_IN_OUT }));
    w.set(withTiming(l.width, { duration: 240, easing: EASE_IN_OUT }));
  }, [value, layouts, x, w, reduced]);

  const pill = useAnimatedStyle(() => ({ width: w.get(), transform: [{ translateX: x.get() }] }));

  return (
    <View style={s.segment} accessibilityRole="tablist">
      <Animated.View style={[s.segmentPill, shadow.hair, pill]} />
      {options.map((o) => {
        const active = o.id === value;
        return (
          <Pressable key={o.id} accessibilityRole="tab" accessibilityState={{ selected: active }}
            onLayout={(e) => { const l = e.nativeEvent.layout; setLayouts((p) => ({ ...p, [o.id]: l })); }}
            onPress={() => { if (!active) { void Haptics.selectionAsync(); onChange(o.id); } }}
            style={s.segmentItem}>
            <Text numberOfLines={1} style={{ fontFamily: F.display, fontSize: 13, color: active ? T.indigo : T.slate }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The design's pill switch; knob and track colour ease together. */
export function Switch({ value, onChange, disabled, label }: { value: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: value, disabled }} disabled={disabled}
      hitSlop={8} onPress={() => { void Haptics.selectionAsync(); onChange(!value); }}>
      <Animated.View style={[s.switch, { backgroundColor: value ? T.obsidian : "#DDDCD6", opacity: disabled ? 0.5 : 1,
        transitionProperty: "backgroundColor", transitionDuration: 180 } as ViewStyle]}>
        <Animated.View style={[s.knob, { transform: [{ translateX: value ? 20 : 0 }], transitionProperty: "transform",
          transitionDuration: 200, transitionTimingFunction: CSS_EASE_OUT }]} />
      </Animated.View>
    </Pressable>
  );
}

// Number that counts up when it changes (text updated on the UI thread, no React renders per frame).
const AnimatedInput = Animated.createAnimatedComponent(TextInput);
export function CountUp({ value, style }: { value: number; style?: StyleProp<TextStyle> }) {
  const n = useSharedValue(0);
  const reduced = useReducedMotion();
  useEffect(() => {
    n.set(reduced ? value : withTiming(value, { duration: 700, easing: EASE_OUT }));
  }, [value, n, reduced]);
  const props = useAnimatedProps(() => {
    const t = String(Math.round(n.get()));
    return { text: t, defaultValue: t } as object;
  });
  return (
    <AnimatedInput editable={false} underlineColorAndroid="transparent" animatedProps={props} accessibilityLabel={String(value)}
      style={[{ padding: 0, margin: 0, fontVariant: ["tabular-nums"] }, style]} />
  );
}

/**
 * Where applications went, as one stacked bar. The bar fills in once when it first shows
 * (a childless cover shrinks off it), so it reads left to right.
 */
export function PlatformBar({ items }: { items: { platform: string; count: number }[] }) {
  const total = items.reduce((a, b) => a + b.count, 0);
  const cover = useSharedValue(100);
  const reduced = useReducedMotion();
  useEffect(() => {
    cover.set(reduced ? 0 : withTiming(0, { duration: 650, easing: EASE_OUT }));
  }, [cover, reduced, total]);
  const coverStyle = useAnimatedStyle(() => ({ width: `${cover.get()}%` }));
  if (!total) return null;
  return (
    <View>
      <View style={{ height: 8, borderRadius: 4, flexDirection: "row", overflow: "hidden", gap: 2 }}>
        {items.map((p) => (
          <View key={p.platform} style={{ flex: p.count, backgroundColor: platformTheme(p.platform).accent === T.slate ? "#9AA3C7" : platformTheme(p.platform).accent }} />
        ))}
        <Animated.View style={[{ position: "absolute", right: 0, top: 0, bottom: 0, backgroundColor: T.indigo }, coverStyle]} />
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 6, marginTop: 10 }}>
        {items.map((p) => (
          <View key={p.platform} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Dot color={platformTheme(p.platform).accent === T.slate ? "#9AA3C7" : platformTheme(p.platform).accent} size={7} />
            <Text style={{ fontFamily: F.semibold, fontSize: 12.5, color: "#fff" }}>
              {p.platform} <Text style={{ fontFamily: F.medium, color: T.onIndigoFaint }}>{p.count}</Text>
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** Rounded company tile with initials, tinted by platform. */
export function Monogram({ name, theme, size = 40 }: { name: string; theme?: Theme; size?: number }) {
  const t = theme ?? platformTheme(null);
  return (
    <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), backgroundColor: t.soft, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ fontFamily: F.displayBold, fontSize: size * 0.34, color: t.accent }}>{initials(name)}</Text>
    </View>
  );
}

export function Dot({ color, size = 8 }: { color: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />;
}

/** A one-line notice (overlaps, things that need you). */
export function Notice({ color, children, action, onAction, onPress }: { color: string; children: ReactNode; action?: string; onAction?: () => void; onPress?: () => void }) {
  return (
    <View style={[s.notice, shadow.hair]}>
      <Pressable onPress={onPress} disabled={!onPress} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Dot color={color} />
        <View style={{ flex: 1 }}>{children}</View>
      </Pressable>
      {action ? <LinkText title={action} onPress={onAction ?? (() => {})} color={color === T.marigold ? "#94560A" : color} /> : null}
    </View>
  );
}

/**
 * Bottom sheet inside a screen. Drag it down (or flick) to dismiss; it springs home otherwise.
 * The backdrop fades with the sheet's position.
 */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const { height: H } = useWindowDimensions();
  const [mounted, setMounted] = useState(open);
  const y = useSharedValue(H);
  const start = useSharedValue(0);
  const reduced = useReducedMotion();

  // Mount, then slide in; slide out, then unmount.
  if (open && !mounted) setMounted(true);
  useEffect(() => {
    if (open) {
      y.set(reduced ? withTiming(0, { duration: 1 }) : withSpring(0, { duration: 320, dampingRatio: 1 }));
    } else if (mounted) {
      y.set(withTiming(H, { duration: reduced ? 1 : 220, easing: EASE_OUT }, (done) => { if (done) scheduleOnRN(setMounted, false); }));
    }
  }, [open, mounted, H, y, reduced]);

  const pan = usePanGesture({
    activeOffsetY: [-8, 8],
    onActivate: () => { start.set(y.get()); },
    onUpdate: (e) => {
      const next = start.get() + e.translationY;
      y.set(next >= 0 ? next : -Math.sqrt(-next) * 2); // resists going up
    },
    onDeactivate: (e) => {
      const projected = y.get() + (e.velocityY / 1000) * 0.998 / (1 - 0.998);
      if (projected > 160) {
        scheduleOnRN(onClose);
      } else {
        y.set(withSpring(0, { duration: 300, dampingRatio: 0.85, velocity: e.velocityY }));
      }
    },
  });

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }));
  const backdropStyle = useAnimatedStyle(() => ({ opacity: interpolate(y.get(), [0, H * 0.6], [1, 0], Extrapolation.CLAMP) }));

  if (!mounted) return null;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <GestureHandlerRootView style={{ flex: 1, justifyContent: "flex-end" }}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(17,21,42,0.5)" }, backdropStyle]}>
          <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Close" />
        </Animated.View>
        <Animated.View style={[s.sheet, sheetStyle]}>
          <GestureDetector gesture={pan}>
            <View style={{ paddingTop: 10, paddingBottom: 4 }}>
              <View style={s.grabber} />
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <Text style={{ fontFamily: F.displayBold, fontSize: 20, color: T.ink, letterSpacing: -0.4 }} accessibilityRole="header">{title}</Text>
                <Press scale={0.92} onPress={onClose} accessibilityLabel="Close" hitSlop={8} style={[s.roundBtn, { width: 32, height: 32, backgroundColor: T.mist }]}>
                  <Ionicons name="close" size={16} color={T.slate} />
                </Press>
              </View>
            </View>
          </GestureDetector>
          {children}
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}

export function Empty({ text, title, action, onAction }: { text: string; title?: string; action?: string; onAction?: () => void }) {
  if (!title) return <Text style={s.empty}>{text}</Text>;
  return (
    <View style={[s.card, shadow.soft, { alignItems: "center", paddingVertical: 28, paddingHorizontal: 22 }]}>
      <Text style={{ fontFamily: F.displayBold, fontSize: 17, color: T.ink, textAlign: "center" }}>{title}</Text>
      <Text style={[s.sub, { textAlign: "center", marginTop: 6, lineHeight: 19, maxWidth: 320 }]}>{text}</Text>
      {action && onAction ? <View style={{ marginTop: 16 }}><Button small title={action} onPress={onAction} /></View> : null}
    </View>
  );
}

export function ErrorText({ error }: { error: string | null }) {
  return error ? <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text> : null;
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: "row", alignItems: "center", gap: 8 }, style]}>{children}</View>;
}

const text = (fontFamily: string, fontSize: number, color: string, extra: TextStyle = {}): TextStyle => ({ fontFamily, fontSize, color, ...extra });

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: T.canvas },
  column: { flex: 1, width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center" },
  pad: { padding: 20, paddingBottom: 48, width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center" },
  tabPad: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: DOCK_SPACE },

  header: { height: 58, paddingHorizontal: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  screenTitle: text(F.displayBold, 24, T.ink, { letterSpacing: -0.7 }),
  roundBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: T.pure, alignItems: "center", justifyContent: "center" },

  card: { backgroundColor: T.pure, borderRadius: 16, padding: 16, marginBottom: 10 },
  sectionHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  sectionTitle: text(F.displayBold, 17, T.ink, { letterSpacing: -0.3 }),

  h1: text(F.displayBold, 26, T.ink, { letterSpacing: -0.7, lineHeight: 31 }),
  title: text(F.displayBold, 15.5, T.ink, { letterSpacing: -0.1 }),
  body: text(F.body, 15, T.ink, { lineHeight: 22 }),
  sub: text(F.medium, 13.5, T.slate, { marginTop: 2 }),
  faint: text(F.medium, 12.5, T.muted),

  badge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, alignSelf: "flex-start" },
  badgeText: text(F.bold, 11.5, T.slate),
  stat: { flex: 1, backgroundColor: T.pure, borderRadius: 16, padding: 14 },
  statValue: text(F.displayBold, 26, T.ink, { letterSpacing: -0.6, fontVariant: ["tabular-nums"] }),
  statLabel: text(F.medium, 12.5, T.slate, { marginTop: 2 }),

  btn: { minHeight: 50, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
  btnSmall: { minHeight: 38, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 15 },
  btnText: text(F.display, 15, "#fff"),

  label: text(F.semibold, 13, T.slate, { marginBottom: 6 }),
  hint: text(F.body, 12.5, T.muted, { marginTop: 6, lineHeight: 17 }),
  input: { minHeight: 48, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12, fontSize: 15, fontFamily: F.body, color: T.ink },

  chip: { minHeight: 34, justifyContent: "center", borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6 },
  segment: { flexDirection: "row", backgroundColor: T.mist, borderRadius: 14, padding: 4 },
  segmentPill: { position: "absolute", top: 4, bottom: 4, left: 0, borderRadius: 11, backgroundColor: T.pure },
  segmentItem: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 38, borderRadius: 11 },
  switch: { width: 48, height: 28, borderRadius: 14, padding: 3, justifyContent: "center" },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: T.pure, boxShadow: "0px 1px 2px rgba(0,0,0,0.18)" },
  notice: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: T.pure, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 13, marginBottom: 10 },

  sheet: { backgroundColor: T.pure, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 22, paddingBottom: 34, maxHeight: "88%", width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center" },
  grabber: { alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: T.divider, marginBottom: 14 },

  empty: text(F.medium, 14, T.muted, { paddingVertical: 14, textAlign: "center" }),
  error: text(F.semibold, 13.5, T.coral, { marginVertical: 8 }),
});
