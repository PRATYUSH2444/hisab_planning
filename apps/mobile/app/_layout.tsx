import { configureApi, queryClient } from "@hisab/api-client";
import { initI18n } from "@hisab/i18n";
import { QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";

initI18n();
configureApi({ baseUrl: process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:3000/api" });

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <Stack screenOptions={{ headerShown: false }} />
    </QueryClientProvider>
  );
}
