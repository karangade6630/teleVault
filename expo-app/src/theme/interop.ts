import { cssInterop } from 'nativewind';
import { Image } from 'expo-image';
import { SafeAreaView } from 'react-native-safe-area-context';

cssInterop(Image, {
  className: 'style',
});

cssInterop(SafeAreaView, {
  className: 'style',
});

