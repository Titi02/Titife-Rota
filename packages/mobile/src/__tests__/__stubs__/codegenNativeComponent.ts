/**
 * Test-only stub for react-native/Libraries/Utilities/codegenNativeComponent.
 * Native component specs are never rendered under react-native-web; this keeps their
 * module-level registration calls from loading React Native's Flow source in Node.
 */
export default function codegenNativeComponent(name: string): string {
  return name;
}
