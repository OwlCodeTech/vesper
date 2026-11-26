CREATE TABLE IF NOT EXISTS library (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        downloadId TEXT NOT NULL UNIQUE,
        hash TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        status TEXT NOT NULL,
        fileDest TEXT NOT NULL,
        thumbnail TEXT,
        configuration TEXT NOT NULL DEFAULT 'default-configuraiton',
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tags(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tag TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS tag_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tagId INTEGER NOT NULL,
        libraryId INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS category_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        categoryId INTEGER NOT NULL,
        libraryId INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sprites ( -- stores video thumbnail spritesheets
        hash TEXT UNIQUE,
        sheet_index INTEGER,
        sheet_blob BLOB,
        cols INTEGER,
        rows INTEGER,
        interval REAL,  -- seconds per frame
        PRIMARY KEY (hash, sheet_index)
    );
    CREATE TABLE IF NOT EXISTS "playlist" (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        parentHash TEXT NOT NULL,
        hash TEXT NOT NULL,
        configuration TEXT NOT NULL,
        title TEXT DEFAULT 'Unknown',
        description TEXT DEFAULT 'NA',
        thumbnail TEXT,
        base64thumb TEXT,
        url TEXT NOT NULL UNIQUE,
        filename TEXT,
        playlist_index INTEGER DEFAULT 0,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        uploader TEXT,
        uploader_id TEXT,
        uploader_url TEXT,
        license TEXT,
        creators TEXT,
        creator TEXT,
        timestamp TEXT,
        upload_date TEXT,
        release_date TEXT,
        release_timestamp TEXT,
        release_year TEXT,
        modified_timestamp TEXT,
        modified_date TEXT,
        channel TEXT,
        channel_id TEXT,
        channel_url TEXT,
        channel_follower_count TEXT,
        channel_is_verified TEXT,
        location TEXT,
        duration INTEGER DEFAULT 0,
        view_count TEXT,
        like_count TEXT,
        dislike_count TEXT,
        repost_count TEXT,
        average_rating TEXT,
        comment_count TEXT,
        age_limit TEXT,
        categories TEXT,
        tags TEXT,
        cast TEXT,
        is_favorite INTEGER NOT NULL DEFAULT 0,
        file_metadata TEXT NOT NULL DEFAULT '{}',
        file_size INTEGER DEFAULT 0,
        bitrate INTEGER DEFAULT 0,
        notes TEXT,
        heatmap TEXT DEFAULT '[]',
        required_pin TEXT DEFAULT '',
        file_missing INTEGER NOT NULL DEFAULT 0, -- set by the library metrics file check
        file_fingerprint TEXT NOT NULL DEFAULT '', -- set by the file check for files that share a size with another item
        source_hash TEXT, -- 来源媒体 hash（处理结果指向原媒体；普通下载为空）
        derived_type TEXT, -- convert / trim / audio / gif / repair 等
        derived_params TEXT, -- 处理参数摘要 JSON
        generated_at TEXT -- 处理结果生成时间
    );

    CREATE TABLE IF NOT EXISTS points_of_interest ( -- bookmarks, chapters, highlights, etc. for playlist items v7.1.6
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        playlist_id INTEGER NOT NULL REFERENCES playlist(id) ON DELETE CASCADE,
        asset_hash TEXT,
        t_ms INTEGER NOT NULL,
        end_t_ms INTEGER,
        type TEXT NOT NULL DEFAULT 'bookmark',
        title TEXT,
        description TEXT,
        payload TEXT, -- json blob for extensibility
        author TEXT,
        source TEXT DEFAULT 'user',
        visibility INTEGER NOT NULL DEFAULT 1, -- 1=visible, 0=hidden
        createdAt TEXT,
        updatedAt TEXT
    );

    -- Subtitle index for full-text search of spoken content. Added in v7.1.9.
    -- One row per (playlist item, language, source). Cues live in cues_json as
    -- a compact array of {t_ms, end_t_ms, text}; plain_text is a flattened copy
    -- of all cue text used by the FTS5 index. No subtitle files are written to
    -- disk by this feature — everything lives in the DB.
    CREATE TABLE IF NOT EXISTS subtitles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        playlist_id INTEGER NOT NULL REFERENCES playlist(id) ON DELETE CASCADE,
        asset_hash TEXT NOT NULL,
        lang TEXT NOT NULL,
        source TEXT NOT NULL,            -- 'manual' | 'auto'
        format TEXT NOT NULL,            -- 'vtt' | 'srt' | 'srv3' | 'ttml'
        cues_json TEXT NOT NULL,         -- [{t_ms, end_t_ms, text}, ...]
        plain_text TEXT NOT NULL,        -- concatenated cue text, for FTS
        createdAt TEXT NOT NULL,
        UNIQUE(playlist_id, lang, source)
    );

CREATE VIRTUAL TABLE IF NOT EXISTS playlist_fts
        USING fts5(
            title, 
            description, 
            uploader,
            notes,
            content='playlist',
            content_rowid='id'
        );

        CREATE TRIGGER IF NOT EXISTS playlist_ai AFTER INSERT ON playlist BEGIN
            INSERT INTO playlist_fts(rowid, title, description, uploader, notes)
            VALUES (new.id, new.title, new.description, new.uploader, new.notes);
        END;

        CREATE TRIGGER IF NOT EXISTS playlist_ad AFTER DELETE ON playlist BEGIN
            INSERT INTO playlist_fts(playlist_fts, rowid, title, description, uploader, notes)
            VALUES ('delete', old.id, old.title, old.description, old.uploader, old.notes);
        END;

        CREATE TRIGGER IF NOT EXISTS playlist_au AFTER UPDATE ON playlist BEGIN
            INSERT INTO playlist_fts(playlist_fts, rowid, title, description, uploader, notes)
            VALUES ('delete', old.id, old.title, old.description, old.uploader, old.notes);
            INSERT INTO playlist_fts(rowid, title, description, uploader, notes)
            VALUES (new.id, new.title, new.description, new.uploader, new.notes);
        END;

CREATE VIRTUAL TABLE IF NOT EXISTS subtitles_fts
        USING fts5(
            plain_text,
            lang UNINDEXED,
            content='subtitles',
            content_rowid='id'
        );

        CREATE TRIGGER IF NOT EXISTS subtitles_ai AFTER INSERT ON subtitles BEGIN
            INSERT INTO subtitles_fts(rowid, plain_text, lang)
            VALUES (new.id, new.plain_text, new.lang);
        END;

        CREATE TRIGGER IF NOT EXISTS subtitles_ad AFTER DELETE ON subtitles BEGIN
            INSERT INTO subtitles_fts(subtitles_fts, rowid, plain_text, lang)
            VALUES ('delete', old.id, old.plain_text, old.lang);
        END;

        CREATE TRIGGER IF NOT EXISTS subtitles_au AFTER UPDATE ON subtitles BEGIN
            INSERT INTO subtitles_fts(subtitles_fts, rowid, plain_text, lang)
            VALUES ('delete', old.id, old.plain_text, old.lang);
            INSERT INTO subtitles_fts(rowid, plain_text, lang)
            VALUES (new.id, new.plain_text, new.lang);
        END;

-- 常用筛选/排序索引：旧库通过 database.migrate() 幂等补齐，不改变数据布局。
CREATE INDEX IF NOT EXISTS idx_playlist_created ON playlist(createdAt DESC);
CREATE INDEX IF NOT EXISTS idx_playlist_parent ON playlist(parentHash, playlist_index);
CREATE INDEX IF NOT EXISTS idx_playlist_configuration ON playlist(configuration);
CREATE INDEX IF NOT EXISTS idx_playlist_favorite ON playlist(is_favorite);
CREATE INDEX IF NOT EXISTS idx_tag_links_library ON tag_links(libraryId);
CREATE INDEX IF NOT EXISTS idx_tag_links_tag ON tag_links(tagId);
CREATE INDEX IF NOT EXISTS idx_category_links_library ON category_links(libraryId);
CREATE INDEX IF NOT EXISTS idx_category_links_category ON category_links(categoryId);
CREATE INDEX IF NOT EXISTS idx_points_playlist ON points_of_interest(playlist_id, visibility);
CREATE INDEX IF NOT EXISTS idx_subtitles_playlist ON subtitles(playlist_id);

CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT
        );

CREATE TABLE IF NOT EXISTS library_settings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            setting_key TEXT NOT NULL UNIQUE,
            setting_order INTEGER NOT NULL,
            title TEXT NOT NULL,
            description TEXT NOT NULL,
            value TEXT NOT NULL,
            type TEXT NOT NULL,
            default_value TEXT NOT NULL,
            is_beta INTEGER NOT NULL DEFAULT 0,
            is_hidden INTEGER NOT NULL DEFAULT 0,
            extra TEXT
        );

CREATE TABLE IF NOT EXISTS url_detection_patterns (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            label TEXT,
            pattern TEXT NOT NULL,
            is_regex INTEGER NOT NULL DEFAULT 0,
            configuration_name TEXT NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 1,
            order_index INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );