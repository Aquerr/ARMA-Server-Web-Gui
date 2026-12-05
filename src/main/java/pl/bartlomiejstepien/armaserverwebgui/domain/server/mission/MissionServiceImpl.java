package pl.bartlomiejstepien.armaserverwebgui.domain.server.mission;

import lombok.AllArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import pl.bartlomiejstepien.armaserverwebgui.domain.server.mission.converter.MissionConverter;
import pl.bartlomiejstepien.armaserverwebgui.domain.server.mission.dto.Mission;
import pl.bartlomiejstepien.armaserverwebgui.domain.server.mission.dto.Missions;
import pl.bartlomiejstepien.armaserverwebgui.domain.server.mission.exception.MissionFileAlreadyExistsException;
import pl.bartlomiejstepien.armaserverwebgui.domain.server.mission.exception.MissionNotFoundException;
import pl.bartlomiejstepien.armaserverwebgui.domain.server.mission.model.MissionEntity;
import pl.bartlomiejstepien.armaserverwebgui.domain.server.storage.config.ServerConfigStorage;
import pl.bartlomiejstepien.armaserverwebgui.domain.server.storage.config.model.ArmaServerConfig;
import pl.bartlomiejstepien.armaserverwebgui.domain.server.storage.mission.MissionFileNameHelper;
import pl.bartlomiejstepien.armaserverwebgui.domain.server.storage.mission.MissionFileStorage;
import pl.bartlomiejstepien.armaserverwebgui.repository.MissionRepository;

import java.io.File;
import java.io.IOException;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@Slf4j
@Service
@AllArgsConstructor
public class MissionServiceImpl implements MissionService
{
    private final MissionFileStorage missionFileStorage;
    private final MissionRepository missionRepository;
    private final ServerConfigStorage serverConfigStorage;
    private final MissionConverter missionConverter;
    private final MissionFileNameHelper missionFileNameHelper;
    private final Clock clock;

    @Override
    public boolean checkMissionFileExists(String fileName)
    {
        return missionFileStorage.doesMissionExists(fileName);
    }

    @Transactional
    @Override
    public void save(MultipartFile multipartFile, boolean overwrite)
    {
        if (!overwrite && checkMissionFileExists(multipartFile.getOriginalFilename()))
            throw new MissionFileAlreadyExistsException();

        try
        {
            String missionTemplate = missionFileNameHelper.resolveMissionNameFromFilePart(multipartFile);
            missionFileStorage.save(multipartFile);

            if (!overwrite)
            {
                addMission(missionTemplate, missionTemplate);
            }
            else
            {
                updateMissionUpdateDate(missionTemplate);
            }
        }
        catch (IOException exception)
        {
            throw new RuntimeException(exception);
        }
    }

    @Transactional
    @Override
    public boolean deleteMission(String template)
    {
        log.info("Deleting mission by template: {}", template);
        if (this.missionRepository.findByTemplate(template).isEmpty())
            throw new MissionNotFoundException("No mission exist for template: " + template);

        this.missionRepository.deleteFirstByTemplate(template);
        return this.missionFileStorage.deleteMission(template);
    }

    @Transactional
    @Override
    public void saveEnabledMissionList(List<String> missionTemplates)
    {
        this.missionRepository.disableAll();
        if (missionTemplates.isEmpty())
            return;

        this.missionRepository.updateAllByTemplateSetEnabled(missionTemplates);
        syncConfigMissions();
    }

    @Transactional(readOnly = true)
    @Override
    public Missions getMissions()
    {
        Map<Boolean, List<Mission>> groupedMissions = this.missionRepository.findAll().stream()
                .map(this.missionConverter::convertToDomainMission)
                .map((mission) -> mission.toBuilder()
                        .sizeBytes(this.missionFileStorage.getMissionFileSize(mission.getTemplate()))
                        .build())
                .collect(Collectors.groupingBy(Mission::isEnabled));

        Missions missions = new Missions();
        missions.setDisabledMissions(groupedMissions.getOrDefault(false, Collections.emptyList()));
        missions.setEnabledMissions(groupedMissions.getOrDefault(true, Collections.emptyList()));
        return missions;
    }

    @Transactional
    @Override
    public void addMission(String name, String template)
    {
        Mission mission = Mission.builder()
                .name(name)
                .template(template)
                .difficulty(Mission.Difficulty.REGULAR)
                .enabled(false)
                .parameters(Collections.emptySet())
                .createdDate(OffsetDateTime.now(clock))
                .updatedDate(OffsetDateTime.now(clock))
                .build();

        this.missionRepository.save(missionConverter.convertToEntity(mission));
    }

    private void updateMissionUpdateDate(String missionTemplate)
    {
        List<MissionEntity> missions = this.missionRepository.findByTemplate(missionTemplate);
        if (missions.isEmpty())
            return;

        MissionEntity missionEntity = missions.getFirst();
        missionEntity.setUpdatedDate(OffsetDateTime.now(clock));
        this.missionRepository.save(missionEntity);
    }

    @Transactional
    @Override
    public void updateMission(long id, Mission mission)
    {
        this.missionRepository.findById(id).orElseThrow(() -> new MissionNotFoundException("Mission not found for id = " + id));
        MissionEntity missionEntity = missionConverter.convertToEntity(mission);
        missionEntity.setUpdatedDate(OffsetDateTime.now(clock));
        missionRepository.save(missionEntity);
        syncConfigMissions();
    }

    @Override
    public File getMissionFile(long missionId)
    {
        MissionEntity missionEntity = this.missionRepository.findById(missionId)
                .orElseThrow(() -> new MissionNotFoundException(missionId));

        return this.missionFileStorage.getMissionFile(missionEntity.getTemplate());
    }

    @Override
    @Transactional
    public void deleteAllMissions(boolean deleteFiles)
    {
        log.info("Deleting all missions. deleteFiles: {}", deleteFiles);
        List<MissionEntity> missionEntities = this.missionRepository.findAll();
        if (deleteFiles)
        {
            for (MissionEntity missionEntity : missionEntities)
            {
                this.missionFileStorage.deleteMission(missionEntity.getTemplate());
            }
        }
        this.missionRepository.deleteAll();
    }

    private void syncConfigMissions()
    {
        List<Mission> missions = this.missionRepository.findAll().stream()
                .map(this.missionConverter::convertToDomainMission)
                .filter(Mission::isEnabled)
                .toList();

        ArmaServerConfig armaServerConfig = this.serverConfigStorage.getServerConfig();
        armaServerConfig.setMissions(new ArrayList<>(missions.stream()
                .map(this.missionConverter::convertToArmaMissionObject)
                .toList()));

        this.serverConfigStorage.saveServerConfig(armaServerConfig);
    }
}
