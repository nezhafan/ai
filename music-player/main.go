package main

import (
	"embed"
	"io/fs"
	"log"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	dist, err := fs.Sub(assets, "frontend/dist")
	if err != nil {
		log.Fatal(err)
	}

	srv := newServer(dist, newStore())

	app := application.New(application.Options{
		Name:        "本地音乐",
		Description: "本地音乐",
		FileAssociations: []string{
			".mp3", ".flac", ".wav", ".m4a", ".aac", ".ogg", ".opus",
		},
		Assets: application.AssetOptions{
			Handler: srv,
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})
	srv.app = app

	app.Event.OnApplicationEvent(events.Common.ApplicationOpenedWithFile, func(event *application.ApplicationEvent) {
		path := event.Context().Filename()
		if path == "" {
			if files := event.Context().OpenedFiles(); len(files) > 0 {
				path = files[0]
			}
		}
		if path == "" {
			return
		}
		srv.queueOpenedFile(path)
		app.Event.Emit("opened-file", path)
	})

	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:                 "本地音乐",
		Width:                 540,
		Height:                290,
		MinWidth:              540,
		MaxWidth:              900,
		MinHeight:             290,
		MaxHeight:             600,
		MaximiseButtonState:   application.ButtonHidden,
		FullscreenButtonState: application.ButtonHidden,
		Mac: application.MacWindow{
			InvisibleTitleBarHeight: 44,
			Backdrop:                application.MacBackdropTranslucent,
			TitleBar:                application.MacTitleBarHiddenInset,
		},
		BackgroundColour: application.NewRGB(0, 0, 0),
		URL:              "/",
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
