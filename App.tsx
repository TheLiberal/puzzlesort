import React, { useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PuzzleProvider } from './src/context/PuzzleContext';
import { HomeScreen } from './src/screens/HomeScreen';
import { PuzzleDetailScreen } from './src/screens/PuzzleDetailScreen';

export default function App() {
  const [activePuzzleId, setActivePuzzleId] = useState<string | null>(null);

  return (
    <SafeAreaProvider>
      <PuzzleProvider>
        <StatusBar style="dark" />
        {activePuzzleId ? (
          <PuzzleDetailScreen
            puzzleId={activePuzzleId}
            onBack={() => setActivePuzzleId(null)}
          />
        ) : (
          <HomeScreen onOpenPuzzle={(id) => setActivePuzzleId(id)} />
        )}
      </PuzzleProvider>
    </SafeAreaProvider>
  );
}
