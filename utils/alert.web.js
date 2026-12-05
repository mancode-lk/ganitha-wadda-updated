// react-native-web's Alert.alert is a no-op. Keep feedback and acknowledgement callbacks
// working in the browser using its accessible built-in dialogs.
export default {
  alert(title, message = "", buttons = []) {
    const text = [title, message].filter(Boolean).join("\n\n");
    if (buttons.length > 1) {
      const cancel = buttons.find(button => button.style === "cancel") || buttons[0];
      const accept = buttons.find(button => button !== cancel) || buttons[1];
      (globalThis.confirm(text) ? accept : cancel)?.onPress?.();
    } else {
      globalThis.alert(text);
      buttons[0]?.onPress?.();
    }
  },
};
