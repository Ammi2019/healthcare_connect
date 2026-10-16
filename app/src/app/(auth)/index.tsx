// Welcome: what the service is, then sign in or create an account.
import { router } from 'expo-router';
import { View } from 'react-native';
import { Body, Button, Gap, Screen, Small, Title } from '@/ui/components';
import { space } from '@/ui/theme';

export default function Welcome() {
    return (
        <Screen edges={['top', 'bottom']}>
            <View style={{ paddingTop: space.xxl * 2 }}>
                <Title>Healthcare Connect</Title>
                <Body muted>Find a verified nurse, midwife or clinical officer near you, book a clinic or home visit, and keep your own health record.</Body>
                <Gap size={space.xl} />
                <Body>• Every practitioner's licence, pledge and equipment are checked.</Body>
                <Body>• Your file is yours: practitioners must ask before they open it.</Body>
                <Body>• You can see everyone who opened it.</Body>
                <Gap size={space.xxl} />
                <Button title="Create an account" onPress={() => router.push('/sign-up')} />
                <Gap size={space.md} />
                <Button title="Sign in" kind="secondary" onPress={() => router.push('/sign-in')} />
                <Gap size={space.xl} />
                <Small>This service is not for emergencies. In an emergency, go to the nearest health facility straight away.</Small>
            </View>
        </Screen>
    );
}
