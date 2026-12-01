export function groupWorkspaceNavigation(items, groups) {
  // Items are already authorized by the caller. Never derive access from group IDs.
  return {
    home: items.filter(([id]) => id === 'dashboard'),
    sections: groups.flatMap(({ id, label, items: ids }) => {
      const links = items.filter(([itemId]) => itemId !== 'dashboard' && ids.includes(itemId));
      return links.length ? [{ id, label, links }] : [];
    }),
  };
}
