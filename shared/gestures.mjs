export function usesCoordinates(device, action) {
  if (action === 'home') return device.platform === 'ios' && device.type !== 'simulator';
  if (action === 'recent') return device.platform !== 'android';
  return ['tap', 'longpress', 'swipe'].includes(action);
}
