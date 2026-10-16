// Colours and spacing for the whole app, in light and dark mode.
import { useColorScheme } from 'react-native';

const light = {
    background: '#F5F7F8',
    surface: '#FFFFFF',
    surfaceMuted: '#EEF2F3',
    border: '#D9E1E4',
    text: '#14232B',
    textMuted: '#5A6B73',
    primary: '#0B6E69',         // calm clinical teal
    primaryText: '#FFFFFF',
    primarySoft: '#E0F1EF',
    danger: '#B42318',
    dangerSoft: '#FDECEA',
    warning: '#9A6200',
    warningSoft: '#FFF4DE',
    success: '#1E7E34',
    successSoft: '#E6F4EA',
};

const dark: typeof light = {
    background: '#0E1518',
    surface: '#162125',
    surfaceMuted: '#1D2A2F',
    border: '#2A3A40',
    text: '#E8EEF0',
    textMuted: '#9AAAB1',
    primary: '#3DB8AF',
    primaryText: '#062523',
    primarySoft: '#16312F',
    danger: '#F2867C',
    dangerSoft: '#3A1D1A',
    warning: '#F0B55A',
    warningSoft: '#3A2D14',
    success: '#6FCF8A',
    successSoft: '#17301E',
};

export type Colors = typeof light;

export function useColors(): Colors {
    return useColorScheme() === 'dark' ? dark : light;
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radius = { sm: 8, md: 12, lg: 16, pill: 999 };
export const font = { small: 13, body: 16, label: 14, title: 22, heading: 18 };
