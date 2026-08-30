import { driver } from 'driver.js';
import 'driver.js/dist/driver.css';

export const initOnboarding = () => {
  const hasRun = localStorage.getItem('gallry_onboarded');
  if (hasRun) return;

  const driverObj = driver({
    showProgress: true,
    animate: true,
    allowClose: false,
    overlayColor: 'rgba(0,0,0,0.85)',
    steps: [
      {
        element: '#gallry-logo',
        popover: {
          title: 'Stealth Vault',
          description: 'Long-press the logo for 1 second to reveal your secure AES-encrypted vault.',
          side: 'bottom',
          align: 'start'
        }
      },
      {
        element: '#swipe-deck-area',
        popover: {
          title: 'The Deck',
          description: 'Swipe Left to Trash, Right to Keep, Down to Vault, Up to Favorite. Double-tap to Zoom.',
          side: 'bottom',
          align: 'center'
        }
      },
      {
        element: '#side-actions',
        popover: {
          title: 'Media Controls',
          description: 'Share instantly, toggle zoom, control video playback, and inspect file metadata.',
          side: 'left',
          align: 'center'
        }
      },
      {
        element: '#action-dock',
        popover: {
          title: 'Action Controls',
          description: 'Mistake? Tap Undo. These buttons map exactly to the swipe gestures if you prefer tapping.',
          side: 'top',
          align: 'center'
        }
      },
      {
        element: '#nav-assistant',
        popover: {
          title: 'AI Search Assistant',
          description: 'Tap here to use the local offline AI to search your gallery by color, time, or folder.',
          side: 'top',
          align: 'center'
        }
      }
    ],
    onDestroyStarted: () => {
      localStorage.setItem('gallry_onboarded', 'true');
      driverObj.destroy();
    }
  });

  setTimeout(() => driverObj.drive(), 600);
};