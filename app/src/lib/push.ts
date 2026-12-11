import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { Platform } from "react-native";
import { api } from "./api";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/** Ask permission, get this phone's Expo push token, and send it to the server.
 *  Needs the EAS-built app (push isn't available in Expo Go on Android). */
export async function registerForPush(): Promise<string | null> {
  if (!Device.isDevice) return null;
  if (Platform.OS === "android") {
    // Android 13+: the channel must exist before asking for the token, or no prompt appears.
    await Notifications.setNotificationChannelAsync("default", {
      name: "Job updates",
      // eslint-disable-next-line import/namespace -- exported via a re-export the lint resolver can't follow; tsc checks it
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted") status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== "granted") return null;
  const projectId =
    (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return null; // run `eas init` once so the app has a project id
  try {
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    await api("/me/push-token", { method: "PUT", body: { token: data } });
    return data;
  } catch {
    return null;
  }
}

/** Tapping a notification opens the screen it points at. */
export function listenForTaps() {
  const open = (response: Notifications.NotificationResponse) => {
    const data = response.notification.request.content.data ?? {};
    if (typeof data.notificationId === "string") {
      void api(`/notifications/${encodeURIComponent(data.notificationId)}`, { method: "PATCH" }).catch(() => {});
    }
    Notifications.clearLastNotificationResponse();
    openNotificationTarget(data);
  };
  const last = Notifications.getLastNotificationResponse();
  if (last) open(last);
  const sub = Notifications.addNotificationResponseReceivedListener(open);
  return () => sub.remove();
}

export function openNotificationTarget(data: Record<string, unknown>) {
  if (data.screen === "company" && typeof data.companyId === "string") {
    router.navigate({ pathname: "/company/[id]", params: { id: data.companyId } });
  } else if (data.screen === "schedule") router.navigate("/schedule");
  else if (data.screen === "mail") router.navigate("/inbox");
  else router.navigate("/");
}
