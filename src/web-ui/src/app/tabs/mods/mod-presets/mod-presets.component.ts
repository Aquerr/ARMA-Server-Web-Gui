import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  EventEmitter,
  input,
  Output,
  Signal,
  signal,
  ViewChild,
  WritableSignal
} from "@angular/core";
import { ServerModsService } from "@service/server-mods.service";
import { LoadingSpinnerMaskService } from "@service/loading-spinner-mask.service";
import { NotificationService } from "@service/notification.service";
import { ModPresetAddDialogComponent } from "./mod-preset-add-dialog/mod-preset-add-dialog.component";
import { Mod, ModStatus } from "@model/mod.model";
import { ModPresetParserService } from "./service/mod-preset-parser.service";
import { MatButton, MatIconButton } from "@angular/material/button";
import { MatMenu, MatMenuItem, MatMenuTrigger } from "@angular/material/menu";
import { MatDivider } from "@angular/material/list";
import { ModPresetItemComponent } from "./mod-preset-item/mod-preset-item.component";
import { MatPaginator, PageEvent } from "@angular/material/paginator";
import { DialogService } from "@service/dialog.service";
import {
  ModPresetImportConfirmationDialogComponent,
  ModToImport
} from "./mod-preset-import-confirmation-dialog/mod-preset-import-confirmation-dialog.component";
import { WorkshopService } from "@service/workshop.service";
import { finalize, map } from "rxjs";
import { ModPresetHtmlGeneratorService } from "@app/tabs/mods/mod-presets/service/mod-preset-html-generator.service";
import { MatFormField, MatInput, MatPrefix } from "@angular/material/input";
import { MatIcon } from "@angular/material/icon";
import { FormControl, FormsModule, ReactiveFormsModule } from "@angular/forms";
import { toSignal } from "@angular/core/rxjs-interop";

@Component({
  selector: "app-mod-presets",
  templateUrl: "./mod-presets.component.html",
  imports: [
    MatButton,
    MatMenu,
    MatDivider,
    MatMenuItem,
    ModPresetItemComponent,
    MatMenuTrigger,
    MatPaginator,
    MatFormField,
    MatIcon,
    FormsModule,
    MatIconButton,
    ReactiveFormsModule,
    MatInput,
    MatPrefix
  ],
  styleUrls: ["./mod-presets.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ModPresetsComponent {
  @ViewChild("presetFileInput") fileInputComponent!: ElementRef<HTMLInputElement>;

  enabledMods = input.required<Mod[]>();
  modPresets: WritableSignal<string[]> = signal([]);

  @Output() modPresetSelected: EventEmitter<string> = new EventEmitter<string>();

  // Paginator
  totalPresets = signal(0);
  pageIndex: WritableSignal<number> = signal(0);
  pageSize: WritableSignal<number> = signal(10);
  searchControl = new FormControl<string>("", { nonNullable: true });
  searchQuery = toSignal(this.searchControl.valueChanges, { initialValue: "" });

  filteredPresets: Signal<string[]> = computed(() => {
    const query = this.searchQuery();
    let presets = this.modPresets();
    if (query) {
      presets = presets.filter((preset) => preset.toLowerCase().includes(query.toLowerCase()));
    }

    return presets.slice(this.pageIndex(), (this.pageIndex() * this.pageSize()) + this.pageSize());
  });

  constructor(
    private modsService: ServerModsService,
    private maskService: LoadingSpinnerMaskService,
    private notificationService: NotificationService,
    private dialogService: DialogService,
    private modPresetParserService: ModPresetParserService,
    private worksopService: WorkshopService,
    private modPresetHtmlGeneratorService: ModPresetHtmlGeneratorService
  ) {
    this.reloadModPresets();
  }

  modPresetImport(event: Event) {
    this.maskService.show();

    const target = event.target as HTMLInputElement;

    if (!target.files) return;

    const file: File = target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = () => {
        const modPreset = this.modPresetParserService.processModPresetFile(reader.result);

        if (modPreset == null) {
          this.notificationService.errorNotification(
            "Could not parse mod preset! Check console for more info."
          );
          return;
        }

        this.worksopService.getInstalledWorkshopItems().pipe(map((response) => {
          return modPreset.entries.map((entry) => {
            const modToImport = {
              id: entry.modId,
              name: entry.name,
              status: ModStatus.MISSING_FILES
            };

            const foundMod = response.mods.find((workshopMod) => workshopMod.fileId === entry.modId);
            if (foundMod) {
              modToImport.status = ModStatus.READY;
            } else {
              const modUnderInstallation = response.modsUnderInstallation.find((modUnderInstallation) => modUnderInstallation.fileId);
              if (modUnderInstallation) {
                modToImport.status = ModStatus.INSTALLING;
              }
            }

            return modToImport;
          }) || [];
        })).subscribe((modsToImport: ModToImport[]) => {
          this.maskService.hide();
          this.showPresetImportConfirmationDialog(file, modPreset.name, modsToImport);
        });
      };
      reader.readAsText(file);
    }
  }

  private showPresetImportConfirmationDialog(file: File, modPresetName: string | null | undefined, modsToImport: ModToImport[]) {
    this.dialogService.open(ModPresetImportConfirmationDialogComponent, (dialogResult: boolean) => {
      if (dialogResult) {
        const modPresetImportRequest = {
          name: modPresetName ?? this.removeFileExtension(file.name),
          modParams: modsToImport.map(
            (entry) => ({ id: entry.id, title: entry.name })
          )
        };

        this.maskService.show();
        this.modsService.importPreset(modPresetImportRequest).subscribe(() => {
          this.maskService.hide();
          this.reloadModPresets();
          this.notificationService.successNotification(
            "Mod preset has been imported!"
          );
        });
      }
    }, {
      modPresetName: modPresetName ?? this.removeFileExtension(file.name),
      modEntries: modsToImport
    }, {
      width: "600px"
    });
  }

  private removeFileExtension(fileName: string): string {
    return fileName.replace(/\.[^/.]+$/, "");
  }

  private reloadModPresets() {
    this.maskService.show();
    this.modsService.getModPresetsNames().subscribe((response) => {
      this.modPresets.set(response.presets);
      this.totalPresets.set(this.modPresets().length);
      this.pageIndex.set(0);
      this.pageSize.set(10);
      this.maskService.hide();
    });
  }

  newPresetClick() {
    this.showModalNewPreset();
  }

  presetImportClick() {
    this.fileInputComponent.nativeElement.click();
  }

  onPresetSelect(presetName: string) {
    this.modPresetSelected.emit(presetName);
  }

  onPresetDelete(presetName: string) {
    this.showModalDeletePreset(presetName);
  }

  onPresetDownload(presetName: string) {
    this.downloadModPreset(presetName);
  }

  downloadModPreset(presetName: string) {
    this.maskService.show();
    this.modsService.getModPresetByName(presetName)
      .pipe(finalize(() => this.maskService.hide()))
      .subscribe((modPreset) => {
        const presetHtml = this.modPresetHtmlGeneratorService.generateHtmlFile(modPreset);
        const blob = new Blob([presetHtml], { type: "text/html;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = presetName + ".html";
        a.click();
        window.URL.revokeObjectURL(url);
      });
  }

  private removePresetFromList(list: string[], presetName: string) {
    list.forEach((value, index) => {
      if (value == presetName) list.splice(index, 1);
    });
  }

  private showModalNewPreset() {
    this.dialogService.open(ModPresetAddDialogComponent, (dialogResult: {
      create: boolean | undefined;
      modPresetName: string;
    }) => {
      if (dialogResult.create) {
        this.modsService
          .savePreset({ name: dialogResult.modPresetName, modNames: [] })
          .subscribe(() => {
            this.reloadModPresets();
            this.notificationService.successNotification("Mod preset created!");
          });
      }
    }, {
      width: "250px",
      enterAnimationDuration: "200ms",
      exitAnimationDuration: "200ms"
    });
  }

  public onPresetSaved(presetName: string) {
    this.showModalSavePreset(presetName);
  }

  private showModalSavePreset(presetName: string) {
    this.dialogService.openCommonConfirmationDialog({
      question: "<p>Enabled mods will be saved as selected preset.</p>"
        + "<p>Are you sure you want to save?</p>",
      confirmButtonLabel: "Save",
      cancelButtonLabel: "Cancel"
    }, (dialogResult: boolean) => {
      if (dialogResult) {
        this.modsService
          .savePreset({
            name: presetName,
            modNames: this.enabledMods().map((mod) => mod.name)
          })
          .subscribe(() => {
            this.reloadModPresets();
            this.notificationService.successNotification("Mod preset saved!");
          });
      }
    });
  }

  private showModalDeletePreset(presetName: string) {
    this.dialogService.openCommonConfirmationDialog({
      question: "<p>Selected mod preset will be deleted.</p>"
        + "<p><b>No mods will be deleted in this process.</b></p>"
        + "<p>Are you sure you want to proceed?</p>",
      confirmButtonLabel: "Delete",
      cancelButtonLabel: "Cancel"
    }, (dialogResult: boolean) => {
      if (dialogResult) {
        this.maskService.show();
        this.modsService.deletePreset(presetName).subscribe(() => {
          this.removePresetFromList(this.modPresets(), presetName);
          this.maskService.hide();
          this.notificationService.successNotification("Mod preset deleted!");
        });
      }
    });
  }

  public changePage(event: PageEvent): void {
    this.pageIndex.set(event.pageIndex);
    this.pageSize.set(event.pageSize);
  }

  public onPaginationClick($event: PointerEvent) {
    $event.stopPropagation();
    $event.preventDefault();
  }
}
