import { Stack, useRouter } from 'expo-router';

import { ErrorCodeBadgeCard } from '@/components/ui';

export default function NotFoundScreen() {
  const router = useRouter();
  return (
    <>
      <Stack.Screen options={{ title: 'Not Found' }} />
      <ErrorCodeBadgeCard
        code="404"
        title="Page Not Found"
        description="The screen or statement link you opened is no longer available."
        actionLabel="Go Home"
        onAction={() => router.replace('/(tabs)')}
      />
    </>
  );
}
