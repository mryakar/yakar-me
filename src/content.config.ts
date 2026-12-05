import { defineCollection } from 'astro:content';
import { file, glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { locales } from './lib/i18n';
import { topics } from './lib/article';
import { FOCUS_STEP, PLACE_NAME } from './lib/photo';
import { allGenres, bookLanguages, categories, categoryOf, isIsbn13 } from './lib/book';
import * as song from './lib/song';
import { bagGroups, levels, PRESENT } from './lib/about';

const lang = z.enum(locales);
const translations = (base: string) => glob({ pattern: `*/{${locales.join(',')}}.md`, base });
const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const positioned = (path: string) =>
  file(path, { parser: (text) => (JSON.parse(text) as object[]).map((entry, position) => ({ ...entry, position })) });
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const focusPercent = z.number().int().min(0).max(100).multipleOf(FOCUS_STEP);

const writing = defineCollection({
  loader: glob({ pattern: '*/index.md', base: './src/content/writing' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    pubDate: z.coerce.date(),
    topic: z.enum(topics),
    mediumUrl: z.url(),
    short: z.string().optional(),
    lang,
  }),
});

const writingTranslations = defineCollection({
  loader: translations('./src/content/writing'),
  schema: z
    .object({
      title: z.string(),
      description: z.string(),
      mediumUrl: z.url(),
      short: z.string().optional(),
    })
    .strict(),
});

const series = defineCollection({
  loader: glob({ pattern: '*/index.md', base: './src/content/photos' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    order: z.number().int(),
    published: z.coerce.date(),
    cover: slug.optional(),
    focus: z.object({ x: focusPercent, y: focusPercent }).strict().optional(),
    lang,
  }),
});

const seriesTranslations = defineCollection({
  loader: translations('./src/content/photos'),
  schema: z
    .object({
      title: z.string(),
      description: z.string(),
      alt: z.record(slug, z.string().min(1).max(250)),
    })
    .strict(),
});

const pages = defineCollection({
  loader: translations('./src/content/pages'),
  schema: z.object({ portraitAlt: z.string().trim().min(1).max(250).optional() }).strict(),
});

const text = z.string().regex(/^[\x20-\x7e]{1,60}$/);
const placeName = z.string().regex(PLACE_NAME);
const variant = z.object({
  file: z.string().regex(/^[a-z0-9-]+-\d+-[0-9a-f]{8}\.(avif|webp)$/),
  width: z.number().int().positive().max(2560),
  height: z.number().int().positive().max(2560),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
const signedStep = z.number().min(-5).max(5);
const effect = z.enum(['Off', 'Weak', 'Strong']);

const photo = z
  .object({
    alt: z.string().min(1).max(250),
    kind: z.enum(['fujifilm', 'phone']),
    make: z.enum(['Fujifilm', 'Apple']),
    model: text,
    lens: text.optional(),
    taken: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}([+-]\d{2}:\d{2})?$/),
    aperture: z.number().min(0.7).max(64),
    shutter: z.number().positive().max(3600),
    iso: z.number().int().min(1).max(409600),
    focalLength: z.number().int().positive().max(2000),
    place: z.object({ district: placeName, city: placeName, country: placeName }).strict(),
    recipe: z
      .object({
        filmSimulation: text,
        dynamicRange: text.optional(),
        highlight: signedStep.optional(),
        shadow: signedStep.optional(),
        color: signedStep.optional(),
        monochromaticColor: z.tuple([z.number().int().min(-18).max(18), z.number().int().min(-18).max(18)]).optional(),
        whiteBalance: text.optional(),
        whiteBalanceShift: z.tuple([z.number().int().min(-9).max(9), z.number().int().min(-9).max(9)]).optional(),
        noiseReduction: signedStep.optional(),
        clarity: signedStep.optional(),
        grain: text.optional(),
        colorChrome: effect.optional(),
        colorChromeBlue: effect.optional(),
      })
      .strict()
      .optional(),
    variants: z.object({
      avif: z.array(variant).min(1),
      webp: z.array(variant).min(1),
    }),
  })
  .strict()
  .refine((p) => (p.kind === 'fujifilm') === (p.recipe !== undefined && p.lens !== undefined), {
    message: 'Fujifilm photos need a lens and a recipe; phone photos have neither',
  });

const photos = defineCollection({ loader: glob({ pattern: '*/*.json', base: './src/content/photos' }), schema: photo });
const portrait = defineCollection({
  loader: glob({ pattern: '*.json', base: './src/content/portrait' }),
  schema: photo,
});

const aboutText = z.record(lang, z.string().trim().min(1));
const year = z.number().int().min(1900).max(2100);

const about = defineCollection({
  loader: positioned('./src/content/about.json'),
  schema: z.discriminatedUnion('kind', [
    z
      .object({
        id: slug,
        kind: z.literal('timeline'),
        from: year,
        to: z.union([year, z.literal(PRESENT)]).optional(),
        text: aboutText,
        position: z.number(),
      })
      .strict(),
    z.object({ id: slug, kind: z.literal('question'), text: aboutText, position: z.number() }).strict(),
    z
      .object({
        id: z.string().regex(/^[a-z]{2,3}$/),
        kind: z.literal('language'),
        level: z.enum(levels),
        position: z.number(),
      })
      .strict(),
    z
      .object({
        id: slug,
        kind: z.literal('bag'),
        group: z.enum(bagGroups),
        label: aboutText,
        name: z.string().trim().min(1).optional(),
        note: aboutText.optional(),
        position: z.number(),
      })
      .strict()
      .refine((item) => item.name !== undefined || item.note !== undefined, {
        message: 'a bag item needs a name or a note',
      }),
    z
      .object({
        id: slug,
        kind: z.literal('desk'),
        label: aboutText,
        name: aboutText,
        detail: aboutText,
        position: z.number(),
      })
      .strict(),
  ]),
});

const districts = defineCollection({
  loader: file('./src/content/districts.json'),
  schema: z
    .object({
      id: z.string().regex(/^Q\d+$/),
      district: placeName,
      city: placeName,
      country: placeName,
      lat: z.number().min(-90).max(90),
      lon: z.number().min(-180).max(180),
      timeZone: z.string().refine((zone) => Intl.supportedValuesOf('timeZone').includes(zone), 'not an IANA time zone'),
    })
    .strict(),
});

const bookLanguage = z.enum(bookLanguages);
const bookText = z.string().trim().min(1);

const book = z
  .object({
    id: z.string().refine(isIsbn13, 'not a valid ISBN-13'),
    title: z.record(lang, bookText),
    originalTitle: bookText,
    author: bookText,
    originalLanguage: bookLanguage,
    readIn: bookLanguage,
    category: z.enum(categories),
    genre: z.enum(allGenres),
    edition: z.number().int().min(2).optional(),
    pages: z.number().int().positive(),
    position: z.number().int().nonnegative(),
  })
  .strict();

const books = defineCollection({
  loader: positioned('./src/content/books.json'),
  schema: z
    .discriminatedUnion('status', [
      book.extend({ status: z.literal('reading'), nowNote: z.record(lang, bookText).optional() }),
      book.extend({ status: z.literal('finished'), finished: month }),
    ])
    .refine((b) => categoryOf(b.genre) === b.category, { message: 'genre does not belong to the category' }),
});

const songText = z.string().trim().min(1);
const link = (pattern: RegExp) => z.string().regex(pattern);

const songEntry = z
  .object({
    id: slug,
    title: songText,
    artist: songText,
    lang: z.string().regex(/^[a-z]{2,3}$/),
    album: songText,
    year: z.number().int().min(1900).max(2100),
    category: z.enum(song.categories),
    genre: z.enum(song.allGenres),
    level: z.number().int().min(1).max(song.LEVELS),
    key: z.enum(song.keys),
    keyEstimated: z.literal(true).optional(),
    firstPlayed: month.optional(),
    links: z
      .object({
        appleMusic: link(/^https:\/\/music\.apple\.com\/[a-z]{2}\/song\/([a-z0-9-]+\/)?\d+$/),
        spotify: link(/^https:\/\/open\.spotify\.com\/(track|album)\/[A-Za-z0-9]{22}$/),
        youtube: link(/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/),
      })
      .strict(),
    position: z.number().int().nonnegative(),
  })
  .strict();

const songs = defineCollection({
  loader: positioned('./src/content/songs.json'),
  schema: z
    .discriminatedUnion('status', [
      songEntry.extend({ status: z.literal('practicing'), nowNote: z.record(lang, songText).optional() }),
      songEntry.extend({ status: z.literal('playing') }),
    ])
    .refine((s) => song.categoryOf(s.genre) === s.category, { message: 'genre does not belong to the category' }),
});

export const collections = {
  writing,
  writingTranslations,
  series,
  seriesTranslations,
  photos,
  portrait,
  districts,
  pages,
  about,
  books,
  songs,
};
