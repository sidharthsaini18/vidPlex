import { clientYoutubeService } from "../src/lib/clientYoutubeService";

async function main() {
  const started = Date.now();
  try {
    const result = await clientYoutubeService.fetchInfo(
      "https://www.youtube.com/watch?v=jNQXAC9IVRw"
    );
    console.log(
      JSON.stringify(
        {
          ok: true,
          via: result.via,
          instance: result.instance ?? null,
          title: result.info.title,
          heights: result.info.heights,
          attempts: result.attempts,
          ms: Date.now() - started,
        },
        null,
        2
      )
    );
  } catch (error) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          name: (error as Error).name,
          message: (error as Error).message,
          attempts: (error as { attempts?: unknown }).attempts ?? null,
          ms: Date.now() - started,
        },
        null,
        2
      )
    );
    process.exitCode = 1;
  }
}

void main();
