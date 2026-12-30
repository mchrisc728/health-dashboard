# Health dashboard

One page that lines up sleep, food, activity and weight by day, from an Oura ring, MyFitnessPal and Apple Health. The hard part is that these apps copy from each other, so the same steps, meal or workout can arrive two or three times. This counts it once and shows you why.

I decided what it should do. Claude Code wrote the code, the tests and this README.

![The main chart, drawn from the made-up month](docs/chart.png)

All the data in this repo is made up. The orange diamonds mark two days when the pretend ring was on its charger and the phone filled in.

## Try it

Download the repo and open `index.html` in a browser. There is nothing to install and no account to make.

1. Click a day to see every number, which app it came from and what the other apps said.
2. Go to **Which app wins** and change the order. Every number updates at once.
3. Go to the duplicates list to see each entry that was set aside, and what counted instead.

To run the tests you need Node 22 and Python 3.9 or newer.

```
node --test test/*.test.js
cd oura-connector && python -m unittest
```

## How it decides what counts

| Case | What happens |
|---|---|
| The same export loaded twice | The newer one replaces the older one |
| One app's reading arrives directly and through Apple Health | The direct one counts |
| Two apps measured the same day | The app you ranked higher counts, never the sum |
| Your first choice has no data that day | The next app steps in and the day is marked |
| Two workouts overlap in time | They are one workout |
| A watch and a phone both counted steps | For each hour, the one that counted more |
| The same snack logged twice in one export | Both count, and it asks you, because people do eat the same thing twice |

You set one default order of apps and can change it for any single metric. Raw entries are never changed or deleted, so any choice can be undone.

## How it is built

- `src/adapter-*.js` and `src/apple-export.js` turn each app's own file into one shared format. A new app, like Whoop, needs one new adapter and nothing else.
- `src/engine.js` holds the rules in the table above. It uses no browser features, so a phone app could use it as is.
- `src/ui.js` and `index.html` draw the page.
- `src/sample.js` writes the made-up month in each app's own file format, so it goes through the same code real files would.
- `oura-connector/` signs in to Oura with its official method and saves your own scores to your own computer.

The page can also open your own export files. It reads them in the browser and sends them nowhere.

## What is not proven yet

- The tests use made-up files that follow each app's published format. Real exports may need small fixes.
- The Oura connector has been tested against a pretend Oura server, not the real one.
- MyFitnessPal does not offer outside access to its data, so its food comes in through Apple Health or its own export file. Nothing here scrapes it.

This is a personal project. It is not made or endorsed by Oura, MyFitnessPal or Apple, and it is not medical advice.
