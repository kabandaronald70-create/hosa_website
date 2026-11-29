-- Remove member bookmarks while preserving saved events, stories and opportunities.
DELETE FROM public.saved_items
WHERE item_type = 'member';

-- Restrict saved items to the three supported content types.
ALTER TABLE public.saved_items
  DROP CONSTRAINT IF EXISTS saved_items_item_type_check;

ALTER TABLE public.saved_items
  ADD CONSTRAINT saved_items_item_type_check
  CHECK (item_type IN ('event', 'story', 'opportunity'));