import Ionicons from "@expo/vector-icons/Ionicons";
import * as Notifications from "expo-notifications";
import { useFocusEffect } from "expo-router";
import { useCallback, useRef } from "react";
import { ActivityIndicator, Alert, AppState, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { Empty, ErrorText, F, MAX_WIDTH, T, s } from "../components/ui";
import { api, type NotificationItem } from "../lib/api";
import { when } from "../lib/format";
import { openNotificationTarget } from "../lib/push";
import { useApi } from "../lib/useApi";

type RowProps = {
  item: NotificationItem;
  markRead: () => Promise<boolean>;
  remove: () => Promise<boolean>;
};

function NotificationRow({ item, markRead, remove }: RowProps) {
  const swipeable = useRef<SwipeableMethods>(null);

  async function swipeRemove() {
    if (!(await remove())) swipeable.current?.close();
  }

  async function open() {
    if (item.readAt || (await markRead())) openNotificationTarget(item.target);
  }

  return (
    <Swipeable
      ref={swipeable}
      overshootRight={false}
      rightThreshold={64}
      onSwipeableOpen={swipeRemove}
      renderRightActions={() => (
        <View style={styles.swipeAction} accessible={false}>
          <Ionicons name="trash-outline" color={T.pure} size={22} />
        </View>
      )}
    >
      <View style={[styles.row, !item.readAt && styles.unreadRow]}>
        <Pressable accessibilityRole="button" onPress={open} style={styles.content}>
          <Text style={s.faint}>{item.source} · {when(item.createdAt)}</Text>
          <Text style={s.title}>{item.title}</Text>
          {!!item.body && <Text style={s.sub}>{item.body}</Text>}
        </Pressable>
        <View style={styles.actions}>
          {item.readAt ? (
            <Text style={s.faint}>Read</Text>
          ) : (
            <Pressable accessibilityRole="button" onPress={() => void markRead()} style={styles.action}>
              <Text style={styles.readAction}>Mark as read</Text>
            </Pressable>
          )}
          <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${item.title}`}
            onPress={() => void swipeRemove()} style={styles.action}>
            <Ionicons name="trash-outline" color={T.slate} size={18} />
          </Pressable>
        </View>
      </View>
    </Swipeable>
  );
}

export default function NotificationsScreen() {
  const { data, error, refreshing, refresh, reload, setData } = useApi<NotificationItem[]>("/notifications");
  const pending = useRef(new Set<string>());

  useFocusEffect(useCallback(() => {
    const state = AppState.addEventListener("change", (next) => {
      if (next === "active") void reload();
    });
    const received = Notifications.addNotificationReceivedListener(() => void reload());
    return () => {
      state.remove();
      received.remove();
    };
  }, [reload]));

  async function update(id: string, method: "PATCH" | "DELETE"): Promise<boolean> {
    if (pending.current.has(id)) return false;
    pending.current.add(id);
    try {
      await api(`/notifications/${encodeURIComponent(id)}`, { method });
      const readAt = new Date().toISOString();
      setData((items) => {
        if (!items) return items;
        if (method === "DELETE") return items.filter((item) => item.id !== id);
        return items.map((item) => item.id === id ? { ...item, readAt } : item);
      });
      return true;
    } catch (e) {
      Alert.alert("Couldn’t update notification", (e as Error).message);
      return false;
    } finally {
      pending.current.delete(id);
    }
  }

  return (
    <FlatList
      style={s.screen}
      contentContainerStyle={styles.list}
      data={data ?? []}
      keyExtractor={(item) => item.id}
      refreshing={refreshing}
      onRefresh={refresh}
      ListHeaderComponent={(
        <View style={styles.intro}>
          {!!data?.length && <Text style={s.faint}>Swipe left to remove a notification.</Text>}
          <ErrorText error={error} />
        </View>
      )}
      ListEmptyComponent={data ? (
        <Empty title="No notifications" text="Mail alerts, schedule reminders and agent updates will appear here." />
      ) : !error ? <ActivityIndicator color={T.cobalt} accessibilityLabel="Loading notifications" /> : undefined}
      renderItem={({ item }) => (
        <NotificationRow item={item} markRead={() => update(item.id, "PATCH")} remove={() => update(item.id, "DELETE")} />
      )}
    />
  );
}

const styles = StyleSheet.create({
  list: { width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center", paddingHorizontal: 20, paddingBottom: 24 },
  intro: { marginBottom: 12 },
  row: { backgroundColor: T.canvas, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.divider, paddingHorizontal: 12 },
  unreadRow: { backgroundColor: T.cobaltSoft },
  content: { paddingTop: 14, gap: 4 },
  actions: { minHeight: 44, flexDirection: "row", gap: 12, alignItems: "center", justifyContent: "space-between" },
  action: { minHeight: 44, minWidth: 48, justifyContent: "center" },
  readAction: { fontFamily: F.semibold, color: T.cobalt, fontSize: 13 },
  swipeAction: { backgroundColor: T.coral, width: 92, justifyContent: "center", alignItems: "center" },
});
