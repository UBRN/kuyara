import { StyleSheet, View } from 'react-native';

import { spacing } from '@/theme/theme';

/**
 * The space between two rows of a virtualised list, as its `ItemSeparatorComponent`: it belongs to
 * the row above it. A `gap` on the list's content container is a space the list does not know, and
 * while an edge of what it keeps drawn falls in one, it draws every row there is.
 */
export function RowSpace() {
  return <View style={styles.space} />;
}

const styles = StyleSheet.create({
  space: { height: spacing.md },
});
