import { glob } from "astro/loaders";
import { z } from "astro/zod";
import { defineCollection, reference } from "astro:content";

const sermons = defineCollection({
  loader: glob({ pattern: "**/*.{md,mdx}", base: "./src/content/notes/weekly-word/sermons" }),
  schema: z.object({
    title: z.string().trim().min(1),
    subtitle: z.string().nullable().optional(),
    description: z.string().trim().min(1),
    date: z.coerce.date(),
    draft: z.boolean().default(false),
    pastor: reference("pastors"),
    series: reference("series").default({ collection: "series", id: "uncategorized" }),
    image: z.string().trim().min(1).default("/covers/series/uncategorized.webp"),
    ignorePodcastUpdate: z.boolean().optional(),
    podcast: z.object({
      title: z.string().nullable().optional(),
      audio: z.string().nullable().optional(),
      image: z.string().nullable().optional(),
      link: z.string().nullable().optional(),
      fileSize: z.number().nullable().optional(),
      duration: z.number().nullable().optional(),
    }),
    verses: z.array(z.string().trim().min(1)).optional(),
  }),
});

const pastors = defineCollection({
  loader: glob({ pattern: "**/*.{md,mdx}", base: "./src/content/notes/weekly-word/pastors" }),
  schema: z.object({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1),
    title: z.string().trim().min(1),
    email: z.email().trim(),
    church: z.object({
      title: z.string().trim().min(1),
      location: z.string().trim().min(1),
    }),
  }),
});

const series = defineCollection({
  loader: glob({ pattern: "**/*.{md,mdx}", base: "./src/content/notes/weekly-word/series" }),
  schema: z.object({
    id: z.string().trim().min(1),
    title: z.string().trim().min(1),
  }),
});

const purposes = defineCollection({
  loader: glob({ pattern: "purposes.json", base: "./src/data" }),
  schema: z.array(
    z.object({
      purpose: z.string().trim().min(1),
      group: z
        .array(
          z.object({
            id: z.string().trim().min(1),
            day: z.number().int().min(1),
            title: z.string().trim().min(1),
            point: z.string().trim().min(1),
            verse: z.string().trim().min(1),
            question: z.string().trim().min(1),
            img: z.string().trim().min(1),
          })
        )
        .min(1),
    })
  ),
});

export const collections = { pastors, purposes, series, sermons };
