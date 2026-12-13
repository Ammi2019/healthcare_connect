// Colours and spacing for the whole app, in light and dark mode.
import { useColorScheme } from 'react-native';

// Light palette = the staff profile mockup (Inter, white bordered cards on a pale grey-green page)
const light = {
    background: '#F4F7F7',
    surface: '#FFFFFF',
    surfaceMuted: '#E6ECEE',    // segmented switch track, pressed rows
    divider: '#EEF2F3',         // lines between rows inside a card
    border: '#DCE4E6',
    text: '#14232B',
    textMuted: '#55666E',
    textFaint: '#8A9AA1',       // chevrons, placeholders
    primary: '#0B6E69',         // calm clinical teal
    primaryDark: '#084F4B',
    primaryText: '#FFFFFF',
    primarySoft: '#E0F1EF',
    danger: '#B42318',
    dangerSoft: '#FDECEA',
    warning: '#7A4A00',
    warningSoft: '#FFF4DE',
    warningBorder: '#F0D49A',
    success: '#14532D',
    successSoft: '#E3F2E8',
};

const dark: typeof light = {
    background: '#0E1518',
    surface: '#162125',
    surfaceMuted: '#1D2A2F',
    divider: '#22323A',
    border: '#2A3A40',
    text: '#E8EEF0',
    textMuted: '#9AAAB1',
    textFaint: '#6F8088',
    primary: '#3DB8AF',
    primaryDark: '#7AD3CC',
    primaryText: '#062523',
    primarySoft: '#16312F',
    danger: '#F2867C',
    dangerSoft: '#3A1D1A',
    warning: '#F0B55A',
    warningSoft: '#3A2D14',
    warningBorder: '#5A4520',
    success: '#6FCF8A',
    successSoft: '#17301E',
};

export type Colors = typeof light;

export function useColors(): Colors {
    return useColorScheme() === 'dark' ? dark : light;
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radius = { sm: 8, button: 10, md: 12, card: 14, lg: 16, pill: 999 };
// Inter on the web (loaded in app/+html.tsx); the phone's system font in the app
export const fontFamily = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
export const font = { small: 13, body: 16, label: 14, title: 22, heading: 18 };
