import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import { Tabs } from "expo-router";
import { useEffect, useState, type ComponentProps } from "react";
import { Pressable, Text, View, type LayoutChangeEvent, type LayoutRectangle } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { EASE_IN_OUT, EASE_OUT, F, T } from "../../components/ui";

type IconName = ComponentProps<typeof Ionicons>["name"];
type DockProps = Parameters<NonNullable<ComponentProps<typeof Tabs>["tabBar"]>>[0];

type TabItem = { label: string; icon: IconName; iconActive: IconName };

const TAB_HEIGHT = 52;
const ITEMS: Record<string, TabItem> = {
  index: { label: "Today", icon: "sunny-outline", iconActive: "sunny" },
  companies: { label: "Companies", icon: "business-outline", iconActive: "business" },
  schedule: { label: "Schedule", icon: "calendar-clear-outline", iconActive: "calendar-clear" },
  inbox: { label: "Mail", icon: "mail-outline", iconActive: "mail" },
  more: { label: "Profile", icon: "person-outline", iconActive: "person" },
};

type DockTabProps = {
  item: TabItem;
  active: boolean;
  reduced: boolean;
  width: number;
  onLayout: (event: LayoutChangeEvent) => void;
  onPress: () => void;
};

function DockTab({ item, active, reduced, width, onLayout, onPress }: DockTabProps) {
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);
  const progress = useSharedValue(0);

  useEffect(() => {
    const engaged = hovered || pressed;
    const target = engaged ? 1 : 0;
    progress.set(reduced ? target : withTiming(target, { duration: engaged ? 220 : 160, easing: EASE_OUT }));
  }, [hovered, pressed, reduced, progress]);

  const fill = useAnimatedStyle(() => ({ transform: [{ scale: progress.get() }] }));
  const radius = Math.hypot(width / 2, TAB_HEIGHT);
  const color = active ? T.indigo : "rgba(255,255,255,0.62)";

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={item.label}
      onLayout={onLayout}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      onPress={onPress}
      style={{ flex: 1, height: TAB_HEIGHT, alignItems: "center", justifyContent: "center", gap: 2 }}
    >
      <View pointerEvents="none" style={{ position: "absolute", inset: 0, borderRadius: 21, overflow: "hidden" }}>
        {width > 0 && (
          <Animated.View style={[{
            position: "absolute", bottom: -radius, left: width / 2 - radius,
            width: radius * 2, height: radius * 2, borderRadius: radius,
            backgroundColor: active ? T.cobaltSoft : T.indigoMid,
          }, fill]} />
        )}
      </View>
      <Ionicons name={active ? item.iconActive : item.icon} size={19} color={color} />
      <Text numberOfLines={1} style={{ fontFamily: active ? F.bold : F.medium, fontSize: 10.5, color }}>
        {item.label}
      </Text>
    </Pressable>
  );
}

/**
 * Floating indigo dock. Every slot keeps its size; a white pill (absolute, childless) glides to the
 * active slot with transforms, so nothing re-lays-out while it moves.
 */
function Dock({ state, emitter, navigateToTab }: DockProps) {
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const [slots, setSlots] = useState<Record<number, LayoutRectangle>>({});
  const x = useSharedValue(0);
  const w = useSharedValue(0);

  useEffect(() => {
    const l = slots[state.index];
    if (!l) return;
    if (!w.get() || reduced) {
      x.set(l.x);
      w.set(l.width);
    } else {
      x.set(withTiming(l.x, { duration: 260, easing: EASE_IN_OUT }));
      w.set(withTiming(l.width, { duration: 260, easing: EASE_IN_OUT }));
    }
  }, [state.index, slots, x, w, reduced]);

  const pill = useAnimatedStyle(() => ({ width: w.get(), transform: [{ translateX: x.get() }] }));

  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center", paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 10) + 4 }}>
      <View accessibilityRole="tablist"
        style={{ width: "100%", maxWidth: 480, flexDirection: "row", backgroundColor: T.indigo, borderRadius: 26, padding: 5, boxShadow: "0px 16px 32px -12px rgba(27,34,66,0.55)" }}>
        <Animated.View style={[{ position: "absolute", top: 5, bottom: 5, left: 0, borderRadius: 21, backgroundColor: T.pure }, pill]} />
        {state.routes.map((route, i) => {
          const item = ITEMS[route.name];
          if (!item) return null;
          const active = state.index === i;
          return (
            <DockTab
              key={route.key}
              item={item}
              active={active}
              reduced={reduced}
              width={slots[i]?.width ?? 0}
              onLayout={(e) => { const l = e.nativeEvent.layout; setSlots((p) => ({ ...p, [i]: l })); }}
              onPress={() => {
                const e = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
                if (!active && !e.defaultPrevented) {
                  void Haptics.selectionAsync();
                  navigateToTab(route.key);
                }
              }}
            />
          );
        })}
      </View>
    </View>
  );
}

export default function TabsLayout() {
  const reduced = useReducedMotion();
  return (
    <Tabs
      tabBar={(props) => <Dock {...props} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: T.canvas },
        // Tabs are peers: a quick crossfade, never a slide.
        animation: reduced ? "none" : "fade",
        freezeOnBlur: true,
      }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="companies" />
      <Tabs.Screen name="schedule" />
      <Tabs.Screen name="inbox" />
      <Tabs.Screen name="more" />
    </Tabs>
  );
}
