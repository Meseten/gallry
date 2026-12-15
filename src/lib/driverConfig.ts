import { driver } from 'driver.js';
import 'driver.js/dist/driver.css';

const STEPS = [
  {
    element: '#gallry-logo',
    popover: {
      title: 'Hidden Vault',
      description: 'Press and hold the Gallry logo for one second to open your hidden, encrypted vault. There is no visible vault button.',
      side: 'bottom' as const,
      align: 'start' as const
    }
  },
  {
    element: '#swipe-deck-area',
    popover: {
      title: 'The Deck',
      description: 'Swipe Left to Trash, Right to Keep, Down to Vault, Up to Favorite. Double-tap to zoom.',
      side: 'bottom' as const,
      align: 'center' as const
    }
  },
  {
    element: '#side-actions',
    popover: {
      title: 'Media Controls',
      description: 'Share, zoom, control video playback, and inspect file details.',
      side: 'left' as const,
      align: 'center' as const
    }
  },
  {
    element: '#action-dock',
    popover: {
      title: 'Action Controls',
      description: 'Mistake? Tap Undo or Redo. These buttons match the swipe gestures.',
      side: 'top' as const,
      align: 'center' as const
    }
  },
  {
    element: '#nav-assistant',
    popover: {
      title: 'AI Search Assistant',
      description: 'Use the local offline assistant to search your gallery by color, date, or folder.',
      side: 'top' as const,
      align: 'center' as const
    }
  }
];

export const initOnboarding = (force = false) => {
  const hasRun = localStorage.getItem('gallry_onboarded');
  if (hasRun && !force) return;

  // Only keep steps whose target element exists right now.
  const steps = STEPS.filter(step => document.querySelector(step.element));
  if (steps.length === 0) return;

  const driverObj = driver({
    showProgress: true,
    animate: true,
    allowClose: true,
    overlayColor: 'rgba(0,0,0,0.85)',
    steps,
    onDestroyStarted: () => {
      localStorage.setItem('gallry_onboarded', 'true');
      driverObj.destroy();
    }
  });

  setTimeout(() => {
    if (document.querySelector('#gallry-logo')) driverObj.drive();
  }, 600);
};

export const resetOnboarding = () => {
  localStorage.removeItem('gallry_onboarded');
  initOnboarding(true);
};
