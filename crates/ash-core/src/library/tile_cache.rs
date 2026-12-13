use lru::LruCache;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum TileRegion {
    Full,
    /// Left, top, right and bottom in millionths of the displayed page.
    Crop([u32; 4]),
    Quad { row: u8, col: u8 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct TileCacheKey {
    pub book_id: Uuid,
    pub page_index: u32,
    pub scale_permille: u32,
    pub tile: TileRegion,
}

pub struct TileLruCache {
    max_bytes: usize,
    current_bytes: usize,
    entries: LruCache<TileCacheKey, Vec<u8>>,
}

impl TileLruCache {
    pub fn new(max_bytes: usize) -> Self {
        Self {
            max_bytes,
            current_bytes: 0,
            entries: LruCache::unbounded(),
        }
    }

    pub fn get(&mut self, key: &TileCacheKey) -> Option<Vec<u8>> {
        self.entries.get(key).cloned()
    }

    pub fn contains_key(&self, key: &TileCacheKey) -> bool {
        self.entries.contains(key)
    }

    pub fn insert(&mut self, key: TileCacheKey, bytes: Vec<u8>) {
        if let Some(prev) = self.entries.pop(&key) {
            self.current_bytes = self.current_bytes.saturating_sub(prev.len());
        }

        if self.max_bytes == 0 || bytes.len() > self.max_bytes {
            return;
        }

        while self.current_bytes.saturating_add(bytes.len()) > self.max_bytes {
            if let Some((_, evicted)) = self.entries.pop_lru() {
                self.current_bytes = self.current_bytes.saturating_sub(evicted.len());
            } else {
                break;
            }
        }

        self.current_bytes = self.current_bytes.saturating_add(bytes.len());
        self.entries.put(key, bytes);
    }

    pub fn remove_book(&mut self, book_id: Uuid) {
        let keys: Vec<TileCacheKey> = self
            .entries
            .iter()
            .filter_map(|(k, _)| if k.book_id == book_id { Some(*k) } else { None })
            .collect();

        for key in keys {
            if let Some(removed) = self.entries.pop(&key) {
                self.current_bytes = self.current_bytes.saturating_sub(removed.len());
            }
        }
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.current_bytes = 0;
    }

    pub fn stats(&self) -> (usize, usize) {
        (self.entries.len(), self.current_bytes)
    }
}
