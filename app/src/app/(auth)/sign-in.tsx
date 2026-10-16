import { useState } from 'react';
import { router } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { formError } from '@/lib/useApi';
import { Button, Field, Gap, Notice, Screen } from '@/ui/components';

export default function SignIn() {
    const { signIn } = useAuth();
    const [identifier, setIdentifier] = useState('');
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<{ message: string; fields: Record<string, string> } | null>(null);

    async function submit() {
        setBusy(true);
        setError(null);
        try {
            await signIn(identifier.trim(), password);
        } catch (e) {
            setError(formError(e));
        } finally {
            setBusy(false);
        }
    }

    return (
        <Screen>
            {error ? <Notice tone="danger" text={error.message} /> : null}
            <Field label="Phone number or email" value={identifier} onChangeText={setIdentifier}
                autoCapitalize="none" autoComplete="username" keyboardType="email-address" placeholder="0971234567"
                error={error?.fields.identifier} />
            <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password"
                onSubmitEditing={submit} error={error?.fields.password} />
            <Button title="Sign in" onPress={submit} busy={busy} disabled={!identifier || !password} />
            <Gap />
            <Button title="New patient? Create an account" kind="ghost" onPress={() => router.replace('/sign-up')} />
            <Button title="Health worker? Join here" kind="ghost" onPress={() => router.replace('/sign-up-worker')} />
        </Screen>
    );
}
